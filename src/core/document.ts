// The record: its header, its sections or the file it carries, and what is missing.
import { readAttached } from './attached.ts';
import { indexOf, readSections, templatesOf } from './section.ts';
import type {
  ClinicalDocument,
  Limits,
  Notice,
  Party,
  Patient,
  Time,
  XmlElement,
} from './types.ts';
import {
  addressText,
  at,
  child,
  children,
  fold,
  HL7,
  nameText,
  notice,
  nullFlavorText,
  quoted,
  readCode,
  telecomText,
  textContent,
  timeText,
} from './values.ts';
import { ReadError, readXml } from './xml.ts';

/** Says why something is not there: the reason the file gives, or that it is missing. */
function absent(
  notices: Notice[],
  element: XmlElement | undefined,
  place: XmlElement,
  label: string,
  missing: string,
): void {
  const reason = element?.attributes.get('nullFlavor');
  if (reason === undefined) notices.push(notice('missing', missing, element ?? place));
  else {
    const message = `${label}: ${nullFlavorText(reason)}.`;
    notices.push(notice('noInformation', message, element ?? place));
  }
}

function timeOf(element: XmlElement | undefined): Time | null {
  const value = element?.attributes.get('value');
  return value === undefined ? null : { value, text: timeText(value) ?? value };
}

function checkedTime(
  notices: Notice[],
  element: XmlElement | undefined,
  place: XmlElement,
  what: { label: string; missing: string; name: string },
): Time | null {
  const time = timeOf(element);
  if (time === null) absent(notices, element, place, what.label, what.missing);
  else if (element !== undefined && timeText(time.value) === null) {
    const message = `${what.name} cannot be read: ${quoted(time.value)}`;
    notices.push(notice('unreadable', message, element));
  }
  return time;
}

function names(elements: XmlElement[]): string[] {
  return elements.map(nameText).filter((name) => name !== '');
}

function identifiers(role: XmlElement): Patient['identifiers'] {
  return children(role, 'id').flatMap((one) => {
    const root = one.attributes.get('root') ?? '';
    const extension = one.attributes.get('extension') ?? '';
    return root === '' && extension === '' ? [] : [{ root, extension }];
  });
}

function readPatient(role: XmlElement, notices: Notice[]): Patient {
  const patient = child(role, 'patient') ?? { ...role, attributes: new Map(), children: [] };
  const called = names(children(patient, 'name'));
  if (called.length === 0) {
    const missing = 'The record does not name the patient.';
    absent(notices, child(patient, 'name'), patient, 'Patient name', missing);
  }
  const birthTime = checkedTime(notices, child(patient, 'birthTime'), patient, {
    label: 'Birth date',
    missing: 'The record gives no birth date.',
    name: 'The birth date',
  });
  const genderCode = child(patient, 'administrativeGenderCode');
  const gender = readCode(genderCode);
  if (gender === null) {
    absent(notices, genderCode, patient, 'Gender', 'The record gives no gender.');
  }
  return {
    names: called,
    identifiers: identifiers(role),
    birthTime,
    gender,
    race: readCode(child(patient, 'raceCode')),
    ethnicGroup: readCode(child(patient, 'ethnicGroupCode')),
    languages: at(patient, 'languageCommunication', 'languageCode').flatMap(
      (one) => one.attributes.get('code') ?? [],
    ),
    addresses: children(role, 'addr')
      .map(addressText)
      .filter((one) => one !== ''),
    telecoms: children(role, 'telecom').flatMap((one) => {
      const value = one.attributes.get('value');
      return value ? [telecomText(value)] : [];
    }),
  };
}

function firstName(elements: XmlElement[]): string | null {
  return names(elements)[0] ?? null;
}

function readAuthor(author: XmlElement): Party {
  const assigned = child(author, 'assignedAuthor');
  const device = assigned && child(assigned, 'assignedAuthoringDevice');
  const software =
    device && (child(device, 'softwareName') ?? child(device, 'manufacturerModelName'));
  return {
    person:
      (assigned && firstName(at(assigned, 'assignedPerson', 'name'))) ??
      (software ? fold(textContent(software)) || null : null),
    organization: assigned ? firstName(at(assigned, 'representedOrganization', 'name')) : null,
    time: timeOf(child(author, 'time')),
  };
}

type Header = Omit<ClinicalDocument, 'root' | 'sections' | 'attached' | 'notices'>;

function readHeader(root: XmlElement, notices: Notice[]): Header {
  const heading = child(root, 'title');
  const title = heading === undefined ? '' : fold(textContent(heading));
  if (title === '') absent(notices, heading, root, 'Title', 'The record has no title.');
  const time = checkedTime(notices, child(root, 'effectiveTime'), root, {
    label: 'Date',
    missing: 'The record has no date.',
    name: 'The date of the record',
  });
  const roles = at(root, 'recordTarget', 'patientRole');
  const patients = roles.map((role) => readPatient(role, notices));
  if (roles.length === 0) {
    absent(notices, undefined, root, 'Patient', 'The record does not name the patient.');
  }
  const authors = children(root, 'author').map(readAuthor);
  if (!authors.some((one) => one.person !== null || one.organization !== null)) {
    absent(notices, undefined, root, 'Author', 'The record does not name an author.');
  }
  const custodian = firstName(
    at(root, 'custodian', 'assignedCustodian', 'representedCustodianOrganization', 'name'),
  );
  if (custodian === null) {
    const missing = 'The record does not name the organization that keeps it.';
    absent(notices, undefined, root, 'Custodian', missing);
  }
  return {
    title: title === '' ? null : title,
    type: readCode(child(root, 'code')),
    templates: templatesOf(root),
    time,
    confidentiality: readCode(child(root, 'confidentialityCode')),
    language: child(root, 'languageCode')?.attributes.get('code') ?? null,
    patients,
    authors,
    custodian,
  };
}

function readBody(
  root: XmlElement,
  notices: Notice[],
): Pick<ClinicalDocument, 'sections' | 'attached'> {
  const [structured] = at(root, 'component', 'structuredBody');
  if (structured) return { sections: readSections(structured, indexOf(root)), attached: null };
  const [other] = at(root, 'component', 'nonXMLBody');
  if (other) return { sections: [], attached: readAttached(other, notices) };
  absent(notices, child(root, 'component'), root, 'Body', 'The record has no body.');
  return { sections: [], attached: null };
}

export function readDocument(input: string | Uint8Array, limits?: Limits): ClinicalDocument {
  const root = readXml(input, limits);
  if (root.name !== 'ClinicalDocument' || root.namespace !== HL7) {
    const message = 'This file is not a CDA record: its root is not a ClinicalDocument of HL7.';
    throw new ReadError('notClinicalDocument', message, root.line, root.column);
  }
  const notices: Notice[] = [];
  const header = readHeader(root, notices);
  return { root, ...header, ...readBody(root, notices), notices };
}
