/** Where something stands in the file. Both start at 1; columns count UTF-16 units. */
export interface Place {
  line: number;
  column: number;
}

export interface XmlElement extends Place {
  /** The name without its prefix. */
  name: string;
  /** The namespace, or an empty string. */
  namespace: string;
  /** By name; an attribute with a prefix stands under `{namespace}name`. */
  attributes: ReadonlyMap<string, string>;
  children: readonly (XmlElement | string)[];
}

export interface Limits {
  /** Size of the input in bytes, or in UTF-16 units when it is a string. */
  readonly size: number;
  /** Elements inside one another. The record is walked level by level, so thousands exhaust the stack. */
  readonly depth: number;
  readonly elements: number;
  /** Attributes of one element. */
  readonly attributes: number;
}

export type ReadProblem =
  | 'limit'
  | 'encoding'
  | 'version'
  | 'doctype'
  | 'entity'
  | 'syntax'
  | 'namespace'
  | 'notClinicalDocument';

export interface Code {
  code: string | null;
  system: string | null;
  /** displayName, else originalText, else the code itself. */
  text: string;
}

export interface Time {
  /** As written in the file: 201309210500-0800. */
  value: string;
  /** September 21, 2013, 05:00 (UTC-08:00). The value itself when it cannot be read. */
  text: string;
}

export interface Template {
  root: string;
  extension: string;
}

export type NoticeKind =
  /** Something every record should show is not there. */
  | 'missing'
  /** The file says itself why something is not there (nullFlavor). */
  | 'noInformation'
  /** Coded entries that no text shows. */
  | 'onlyCoded'
  /** A reference to text that the file does not hold. */
  | 'brokenReference'
  /** Something is there and is not shown: a picture, an attached file, an unknown element. */
  | 'notShown'
  /** A value that breaks its own format. */
  | 'unreadable';

export interface Notice extends Place {
  kind: NoticeKind;
  /** One sentence for the reader. */
  message: string;
}

export interface Patient {
  names: string[];
  identifiers: { root: string; extension: string }[];
  birthTime: Time | null;
  gender: Code | null;
  race: Code | null;
  ethnicGroup: Code | null;
  languages: string[];
  addresses: string[];
  telecoms: string[];
}

export interface Party {
  person: string | null;
  organization: string | null;
  time: Time | null;
}

export interface Text {
  kind: 'text';
  text: string;
  styles: readonly Style[];
  /** Marked in the file as put in or taken out since the last version. */
  revised: 'insert' | 'delete' | null;
}
export type Style = 'bold' | 'italics' | 'underline' | 'emphasis' | 'sup' | 'sub';

export type Inline = Text | { kind: 'break' } | { kind: 'footnoteRef'; number: number | null };

export type Block =
  | { kind: 'paragraph'; caption: Inline[]; content: Inline[] }
  | { kind: 'list'; ordered: boolean; caption: Inline[]; items: Block[][] }
  | { kind: 'table'; caption: Inline[]; head: Row[]; body: Row[]; foot: Row[] }
  | { kind: 'footnote'; number: number; content: Block[] };

export type Row = Cell[];

export interface Cell {
  header: boolean;
  columnSpan: number;
  rowSpan: number;
  content: Block[];
}

export interface Section extends Place {
  title: string | null;
  code: Code | null;
  templates: Template[];
  content: Block[];
  /** Coded entries directly in this section. */
  entries: number;
  sections: Section[];
  notices: Notice[];
}

export interface AttachedFile {
  mediaType: string | null;
  /** Size after decoding, or null when the file is only named. */
  bytes: number | null;
  /** The words, when it is plain text. */
  text: string | null;
  /** The address the record names instead of holding the file. It is never opened. */
  reference: string | null;
}

export interface ClinicalDocument {
  /** The whole file as a tree. */
  root: XmlElement;
  title: string | null;
  type: Code | null;
  templates: Template[];
  time: Time | null;
  confidentiality: Code | null;
  language: string | null;
  patients: Patient[];
  authors: Party[];
  custodian: string | null;
  sections: Section[];
  /** The body, when the record is another file in a CDA envelope. */
  attached: AttachedFile | null;
  /** About the header and the body. Those about a section stand with the section. */
  notices: Notice[];
}

export interface Finding extends Place {
  /** The number HL7 gave the rule, such as 1198-5266, with its suffix if it has one. */
  rule: string;
  /** /ClinicalDocument/component/structuredBody/component[3]/section */
  path: string;
  message: string;
}

export interface CheckReport {
  /** Templates in the document that have rules here. Empty: nothing was checked. */
  checked: (Template & { name: string; path: string })[];
  findings: Finding[];
}
