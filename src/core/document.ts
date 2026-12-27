// The record: its header, its sections or the file it carries, and what is missing.
import { readAttached } from './attached.ts';
import { indexOf, readSections, templatesOf } from './section.ts';
import type {
  ClinicalDocument,
  Code,
  Limits,
  Notice,
  Party,
  Patient,
  Time,
  XmlElement,
} from './types.ts';
import {
  absent,
  addressText,
  at,
  child,
  children,
  fold,
  HL7,
  leftOver,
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

/** The first element along a path that says why there is nothing. */
function silent(from: XmlElement, ...path: string[]): XmlElement | undefined {
  for (let length = 1; length <= path.length; length += 1) {
    const found = at(from, ...path.slice(0, length)).find((one) =>
      one.attributes.has('nullFlavor'),
    );
    if (found !== undefined) return found;
  }
  return undefined;
}

function timeOf(notices: Notice[], element: XmlElement | undefined, name: string): Time | null {
  if (element === undefined) return null;
  const value = element.attributes.get('value');
  if (value === undefined) return null;
  const text = timeText(value);
  if (text === null) {
    notices.push(notice('unreadable', `${name} cannot be read: ${quoted(value)}`, element));
  }
  return { value, text: text ?? value };
}

function checkedTime(
  notices: Notice[],
  element: XmlElement | undefined,
  place: XmlElement,
  what: { label: string; missing: string; name: string },
): Time | null {
  const time = timeOf(notices, element, what.name);
  if (time === null) absent(notices, element, place, what.label, what.missing);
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

/** A code that need not be there, but whose absence the file may explain. */
function explained(notices: Notice[], element: XmlElement | undefined, label: string): Code | null {
  if (element === undefined) return null;
  const code = readCode(element);
  const reason = element.attributes.get('nullFlavor');
  if (code === null && reason !== undefined) {
    notices.push(notice('noInformation', `${label}: ${nullFlavorText(reason)}.`, element));
  }
  return code;
}

function readPatient(role: XmlElement, notices: Notice[]): Patient {
  const patient = child(role, 'patient') ?? { ...role, attributes: new Map(), children: [] };
  const called = names(children(patient, 'name'));
  if (called.length === 0) {
    const missing = 'The record does not name the patient.';
    absent(notices, silent(role, 'patient', 'name'), patient, 'Patient name', missing);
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
  const race = explained(notices, child(patient, 'raceCode'), 'Race');
  const ethnicGroup = explained(notices, child(patient, 'ethnicGroupCode'), 'Ethnic group');
  const all = { ...role, children: [...role.children, ...patient.children] };
  const codes = ['administrativeGenderCode', 'birthTime', 'raceCode', 'ethnicGroupCode'];
  const repeated = ['addr', 'telecom', 'name', 'languageCommunication'];
  leftOver(notices, all, 'the patient', repeated, 'patient', ...codes);
  return {
    names: called,
    identifiers: identifiers(role),
    birthTime,
    gender,
    race,
    ethnicGroup,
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

function readAuthor(author: XmlElement, notices: Notice[]): Party {
  const assigned = child(author, 'assignedAuthor');
  const device = child(assigned, 'assignedAuthoringDevice');
  const software = child(device, 'softwareName') ?? child(device, 'manufacturerModelName');
  return {
    person:
      (assigned && firstName(at(assigned, 'assignedPerson', 'name'))) ??
      (software ? fold(textContent(software)) || null : null),
    organization: assigned ? firstName(at(assigned, 'representedOrganization', 'name')) : null,
    time: timeOf(notices, child(author, 'time'), 'The time of the author'),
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
    const missing = 'The record does not name the patient.';
    absent(notices, silent(root, 'recordTarget'), root, 'Patient', missing);
  }
  const authors = children(root, 'author').map((one) => readAuthor(one, notices));
  if (!authors.some((one) => one.person !== null || one.organization !== null)) {
    const reason = silent(root, 'author', 'assignedAuthor', 'assignedPerson', 'name');
    absent(notices, reason, root, 'Author', 'The record does not name an author.');
  }
  const keeper = ['custodian', 'assignedCustodian', 'representedCustodianOrganization', 'name'];
  const custodian = firstName(at(root, ...keeper));
  if (custodian === null) {
    const missing = 'The record does not name the organization that keeps it.';
    absent(notices, silent(root, ...keeper), root, 'Custodian', missing);
  }
  const once = [
    'title',
    'code',
    'effectiveTime',
    'confidentialityCode',
    'languageCode',
    'custodian',
  ];
  leftOver(notices, root, 'the header', ['recordTarget', 'author', 'component'], ...once);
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
  const structured = at(root, 'component', 'structuredBody');
  const [file, ...more] = at(root, 'component', 'nonXMLBody');
  if (structured.length === 0 && file === undefined) {
    absent(notices, child(root, 'component'), root, 'Body', 'The record has no body.');
  }
  for (const one of more)
    notices.push(notice('notShown', 'Another attached file is not shown.', one));
  for (const one of children(root, 'component')) {
    leftOver(notices, one, 'the body', ['structuredBody', 'nonXMLBody']);
  }
  for (const one of structured) leftOver(notices, one, 'the body', ['component']);
  const index = indexOf(root);
  return {
    sections: structured.flatMap((one) => readSections(one, index, notices)),
    attached: file === undefined ? null : readAttached(file, notices),
  };
}

export function readDocument(
  input: string | Uint8Array,
  limits?: Partial<Limits>,
): ClinicalDocument {
  const root = readXml(input, limits);
  if (root.name !== 'ClinicalDocument' || root.namespace !== HL7) {
    const message = 'This file is not a CDA record: its root is not a ClinicalDocument of HL7.';
    throw new ReadError('notClinicalDocument', message, root.line, root.column);
  }
  const notices: Notice[] = [];
  const header = readHeader(root, notices);
  return { root, ...header, ...readBody(root, notices), notices };
}
