import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import type { ReadProblem, XmlElement } from '../src/core/types.ts';
import { LIMITS, ReadError, readXml } from '../src/core/xml.ts';
import { elements, textOf } from './support.ts';

/** What was wrong and where, as `code line:column`. */
function problem(input: string | Uint8Array, limits = LIMITS): string {
  try {
    readXml(input, limits);
  } catch (error) {
    if (error instanceof ReadError) return `${error.code} ${error.line}:${error.column}`;
    throw error;
  }
  return 'read';
}
const bytes = (text: string) => new TextEncoder().encode(text);

describe('what is read', () => {
  test('elements, attributes, text and their places', () => {
    const root = readXml('<a xmlns="urn:x"\n  id="1">one<b/>two</a>');
    expect(root).toMatchObject({ name: 'a', namespace: 'urn:x', line: 1, column: 1 });
    expect([...root.attributes]).toEqual([['id', '1']]);
    expect(root.children[0]).toBe('one');
    expect(root.children[1]).toMatchObject({ name: 'b', namespace: 'urn:x', line: 2, column: 13 });
    expect(root.children[2]).toBe('two');
  });

  test('prefixes, also redefined inside, and attributes with a prefix', () => {
    const root = readXml('<p:a xmlns:p="urn:1" p:x="1" x="2"><p:b xmlns:p="urn:2"/><p:c/></p:a>');
    expect(elements(root).map(({ name, namespace }) => `${namespace} ${name}`)).toEqual([
      'urn:1 a',
      'urn:2 b',
      'urn:1 c',
    ]);
    expect([...root.attributes]).toEqual([
      ['{urn:1}x', '1'],
      ['x', '2'],
    ]);
  });

  test('the five named entities and numbered characters', () => {
    expect(textOf(readXml('<a>&lt;&gt;&amp;&quot;&apos;&#65;&#x1F600;</a>'))).toBe('<>&"\'A😀');
    expect(readXml('<a b="&#10;&lt;"/>').attributes.get('b')).toBe('\n<');
  });

  test('CDATA is text, comments and processing instructions are nothing', () => {
    const root = readXml(
      '<?xml-stylesheet href="x"?><a>1<![CDATA[<b>&amp;]]><!-- 2 --><?x y?>3</a>',
    );
    expect(root.children.join('')).toBe('1<b>&amp;3');
  });

  test('line ends become one newline, blanks in attributes become spaces', () => {
    const root = readXml('<a b="1\r\n2\t3">x\r\ny\rz</a>');
    expect(textOf(root)).toBe('x\ny\nz');
    expect(root.attributes.get('b')).toBe('1 2 3');
  });

  test('names that mean something to JavaScript are only names', () => {
    const root = readXml('<__proto__ constructor="1" __proto__="2"><toString/></__proto__>');
    expect(root.name).toBe('__proto__');
    expect(root.attributes.get('__proto__')).toBe('2');
    expect(({} as Record<string, unknown>)['constructor']).toBe(Object);
  });
});

describe('encodings', () => {
  test('UTF-8 with and without a mark, UTF-16 with a mark', () => {
    expect(textOf(readXml(bytes('\uFEFF<a>ä</a>')))).toBe('ä');
    expect(textOf(readXml(Buffer.from('\uFEFF<a>ä</a>', 'utf16le')))).toBe('ä');
    expect(textOf(readXml(Buffer.from('\uFEFF<a>ä</a>', 'utf16le').swap16()))).toBe('ä');
  });
  test('ISO-8859-1, windows-1252 and US-ASCII when the file says so', () => {
    for (const name of ['ISO-8859-1', 'windows-1252']) {
      const file = Buffer.from(`<?xml version="1.0" encoding="${name}"?><a>é</a>`, 'latin1');
      expect(textOf(readXml(file))).toBe('é');
    }
    expect(textOf(readXml(bytes('<?xml version="1.0" encoding="US-ASCII"?><a>e</a>')))).toBe('e');
  });
  test.each([
    ['bytes that are not UTF-8', Buffer.from('<a>é</a>', 'latin1')],
    ['an encoding that is not supported', bytes('<?xml version="1.0" encoding="EBCDIC-US"?><a/>')],
    ['UTF-16 without a mark', Buffer.from('<a/>', 'utf16le')],
    ['UTF-8 that says UTF-16', bytes('<?xml version="1.0" encoding="UTF-16"?><a/>')],
  ])('refuses %s', (_, file) => {
    expect(problem(file)).toMatch(/^encoding /u);
  });
  test('a string has been decoded already: what it says about its encoding is not used', () => {
    expect(textOf(readXml('<?xml version="1.0" encoding="UTF-16"?><a>ä</a>'))).toBe('ä');
  });
});

describe('what is refused, and where', () => {
  test.each<[string, string, ReadProblem, string]>([
    ['nothing', '', 'syntax', '1:1'],
    ['text only', 'hello', 'syntax', '1:1'],
    ['a document type', '<?xml version="1.0"?>\n<!DOCTYPE a><a/>', 'doctype', '2:1'],
    [
      'an external entity',
      '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>',
      'doctype',
      '1:1',
    ],
    ['an unknown entity', '<a>\n &nbsp;</a>', 'entity', '2:2'],
    ['a bare ampersand', '<a>1 & 2</a>', 'syntax', '1:6'],
    ['tags that cross', '<a>\n<b></a></b>', 'syntax', '2:4'],
    ['a tag left open', '<a><b></b>', 'syntax', '1:11'],
    ['two roots', '<a/><b/>', 'syntax', '1:5'],
    ['text after the root', '<a/>x', 'syntax', '1:5'],
    ['the same attribute twice', '<a b="1" b="2"/>', 'syntax', '1:10'],
    [
      'the same attribute twice by namespace',
      '<a xmlns:p="u" xmlns:q="u" p:b="1" q:b="2"/>',
      'namespace',
      '1:36',
    ],
    ['a prefix nobody declared', '<a><p:b/></a>', 'namespace', '1:4'],
    ['no quotes', '<a b=1/>', 'syntax', '1:6'],
    ['< in an attribute', '<a b="<"/>', 'syntax', '1:7'],
    [']]> in text', '<a>]]></a>', 'syntax', '1:4'],
    ['-- in a comment', '<a><!-- -- --></a>', 'syntax', '1:9'],
    ['a colon in a processing instruction', '<a><?b:c?></a>', 'namespace', '1:4'],
    ['a control character', '<a>\u0001</a>', 'syntax', '1:4'],
    ['a numbered control character', '<a>&#0;</a>', 'syntax', '1:4'],
    ['a declaration that is not at the start', ' <?xml version="1.0"?><a/>', 'syntax', '1:2'],
    ['XML 1.1', '<?xml version="1.1"?><a/>', 'version', '1:1'],
  ])('%s', (_, input, code, place) => {
    expect(problem(input)).toBe(`${code} ${place}`);
  });

  test('the message is one sentence and never repeats the file', () => {
    try {
      readXml('<a>&secret-name-from-the-file;</a>');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ReadError);
      expect((error as Error).message).toMatch(/^[A-Z][^\n]*\.$/u);
      expect((error as Error).message).not.toContain('secret');
    }
  });
});

describe('limits', () => {
  test('each one holds exactly', () => {
    const small = { size: 100, depth: 3, elements: 4, attributes: 2 };
    expect(problem('<a><b><c/></b><d/></a>', small)).toBe('read');
    expect(problem('<a><b><c><d/></c></b></a>', small)).toBe('limit 1:10');
    expect(problem('<a><b/><c/><d/><e/></a>', small)).toBe('limit 1:16');
    expect(problem('<a x="1" y="2"/>', small)).toBe('read');
    expect(problem('<a x="1" y="2" z="3"/>', small)).toMatch(/^limit 1:/u);
    expect(problem(`<a>${'x'.repeat(93)}</a>`, small)).toBe('read');
    expect(problem(`<a>${'x'.repeat(94)}</a>`, small)).toBe('limit 1:1');
    expect(problem(bytes(`<a>${'x'.repeat(94)}</a>`), small)).toBe('limit 1:1');
  });

  test('a million open tags do not break the stack', () => {
    expect(problem('<a>'.repeat(1_000_000))).toMatch(/^limit /u);
  });

  // Each one is slow in readers that look back or build strings piece by piece.
  test.each([
    ['text', (n: number) => `<a>${'x '.repeat(n)}</a>`],
    ['references', (n: number) => `<a>${'&#65;'.repeat(n / 4)}</a>`],
    ['an open comment', (n: number) => `<a><!--${'- '.repeat(n)}`],
    ['an open CDATA', (n: number) => `<a><![CDATA[${']'.repeat(n)}`],
    ['an open attribute', (n: number) => `<a b="${' '.repeat(n)}`],
    ['blanks in a tag', (n: number) => `<a${' '.repeat(n)}`],
    ['brackets', (n: number) => `<a>${']]'.repeat(n)}</a>`],
    ['small elements', (n: number) => `<a>${'<b/>'.repeat(n / 8)}</a>`],
    [
      'prefixes',
      (n: number) =>
        `<a ${Array.from({ length: 90 }, (_, i) => `xmlns:p${i}="u${i}"`).join(' ')}>${'<p89:b/>'.repeat(n / 20)}</a>`,
    ],
  ])('time grows evenly: %s', { retry: 2 }, (_, make) => {
    const time = (n: number) => {
      const text = make(n);
      let best = Number.POSITIVE_INFINITY;
      for (let round = 0; round < 3; round += 1) {
        const start = performance.now();
        problem(text);
        best = Math.min(best, performance.now() - start);
      }
      return best;
    };
    time(20_000);
    const [one, eight] = [time(200_000), time(1_600_000)];
    expect(eight).toBeLessThan(Math.max(one, 4) * 24);
  });
});

describe('any input', () => {
  const nasty = fc.array(
    fc.constantFrom(
      '<',
      '>',
      '/',
      '&',
      ';',
      '#',
      'x',
      '"',
      "'",
      '=',
      '!',
      '?',
      '-',
      '--',
      '[',
      ']',
      ']]>',
      '<a',
      '</a>',
      '<!--',
      '-->',
      '<![CDATA[',
      '<?',
      '?>',
      '<!DOCTYPE',
      'xmlns',
      'xmlns:',
      ':',
      ' ',
      '\n',
      '\r',
      '\0',
      '&lt;',
      '&#x',
      '<ClinicalDocument xmlns="urn:hl7-org:v3">',
      '😀',
      '\uD800',
      '\uFFFE',
    ),
    { maxLength: 40 },
  );
  test('is read or refused with a ReadError, nothing else', () => {
    const only = (input: string | Uint8Array) => {
      try {
        readXml(input);
      } catch (error) {
        expect(error).toBeInstanceOf(ReadError);
      }
    };
    fc.assert(
      fc.property(nasty, (parts) => only(parts.join(''))),
      { numRuns: 3000 },
    );
    fc.assert(fc.property(fc.uint8Array({ maxLength: 60 }), only), { numRuns: 1000 });
  });

  test('a tree that is written down is read back the same', () => {
    const name = fc.stringMatching(/^[A-Za-z_][\w.-]{0,6}$/u).filter((n) => !/^xml/iu.test(n));
    const text = fc
      .string({ unit: 'grapheme', minLength: 1, maxLength: 12 })
      // biome-ignore lint/suspicious/noControlCharactersInRegex: XML does not allow them.
      .filter((t) => !/[\u0000-\u001F\uFFFE\uFFFF]|\p{Cs}/u.test(t));
    type Tree = { name: string; attributes: [string, string][]; children: (Tree | string)[] };
    const { tree } = fc.letrec<{ tree: Tree }>((tie) => ({
      tree: fc.record({
        name,
        attributes: fc.uniqueArray(fc.tuple(name, text), { maxLength: 3, selector: ([n]) => n }),
        children: fc.array(fc.oneof({ maxDepth: 3 }, text, tie('tree')), { maxLength: 4 }),
      }),
    }));
    const escaped = (t: string) =>
      t
        .replace(/&/gu, '&amp;')
        .replace(/</gu, '&lt;')
        .replace(/>/gu, '&gt;')
        .replace(/"/gu, '&#34;');
    const write = (t: Tree | string): string => {
      if (typeof t === 'string') return escaped(t);
      const attributes = t.attributes.map(([n, v]) => ` ${n}="${escaped(v)}"`).join('');
      return `<${t.name}${attributes}>${t.children.map(write).join('')}</${t.name}>`;
    };
    const shape = (t: Tree | XmlElement): unknown => [
      t.name,
      [...t.attributes],
      t.children.reduce<unknown[]>((all, child) => {
        if (typeof child !== 'string') all.push(shape(child));
        else if (typeof all.at(-1) === 'string') all.push(`${all.pop()}${child}`);
        else all.push(child);
        return all;
      }, []),
    ];
    fc.assert(
      fc.property(tree, (one) => {
        expect(shape(readXml(write(one)))).toEqual(shape(one));
      }),
      { numRuns: 500 },
    );
  });
});

describe('every reason to refuse has its sentence', () => {
  const told = (input: string | Uint8Array) => {
    try {
      readXml(input);
    } catch (error) {
      if (error instanceof ReadError) return `${error.line}:${error.column} ${error.message}`;
      throw error;
    }
    return 'read';
  };
  test.each<[string, string]>([
    ['x', '1:1 This is not an XML document.'],
    ['<', '1:2 A name is expected here.'],
    ['<a', '1:3 A tag is not complete.'],
    ['<\na/>\n', '1:2 A name is expected here.'],
    ['<a b', '1:5 The markup is not complete.'],
    ['<a/', '1:3 The markup is not complete.'],
    ['<a b="1"c="2"/>', '1:9 A tag is not complete.'],
    ['<a b="1" b="2"/>', '1:10 An attribute stands twice.'],
    ['<a b=1/>', '1:6 An attribute value needs quotes.'],
    ['<a b="12<"/>', '1:9 A "<" may not stand in an attribute.'],
    ['<a b="&amp;1<"/>', '1:13 A "<" may not stand in an attribute.'],
    ['<a b="1', '1:6 The file ends inside markup.'],
    ['<a>1\u0001</a>', '1:5 The file holds a character XML does not allow.'],
    ['<a><!--\u0001--></a>', '1:8 The file holds a character XML does not allow.'],
    ['<a><![CDATA[1\u0001]]></a>', '1:14 The file holds a character XML does not allow.'],
    ['<a><?b \u0001?></a>', '1:8 The file holds a character XML does not allow.'],
    ['<a b="\u0001"/>', '1:7 The file holds a character XML does not allow.'],
    ['<a>&#xD800;</a>', '1:4 A numbered character is not allowed in XML.'],
    ['<a>&#x110000;</a>', '1:4 A numbered character is not allowed in XML.'],
    ['<a>&;</a>', '1:4 An "&" does not start a reference.'],
    ['<a>&nbsp;</a>', '1:4 Only the five named entities of XML are read.'],
    ['<a>12]]></a>', '1:6 "]]>" may not stand in text.'],
    ['<a><!-- 1 -- 2 --></a>', '1:11 A comment may not hold "--".'],
    ['<a><!--->', '1:4 The file ends inside markup.'],
    ['<a><?xml?></a>', '1:4 The XML declaration may only stand at the start.'],
    ['<a><?b:c?></a>', '1:4 This name may not have a colon.'],
    ['<a><?b/?></a>', '1:7 A processing instruction is not complete.'],
    ['<?xml version="2.0"?><a/>', '1:1 The XML declaration cannot be read.'],
    ['<?xml version="1.1"?><a/>', '1:1 XML 1.1 is not read, only XML 1.0.'],
    ['<!DOCTYPE a><a/>', '1:1 A file with a document type declaration is not read.'],
    ['<a>', '1:4 The file ends before its last end tag.'],
    ['<a></b>', '1:4 An end tag does not fit.'],
    ['<a></a x>', '1:8 The markup is not complete.'],
    ['<a/><b/>', '1:5 Something stands after the end.'],
    ['<:a/>', '1:1 A name has a colon where it may not.'],
    ['<a:/>', '1:1 A name has a colon where it may not.'],
    ['<a:b:c/>', '1:1 A name has a colon where it may not.'],
    ['<a:1/>', '1:1 A name has a colon where it may not.'],
    ['<a:b/>', '1:1 A prefix is used that nobody declared.'],
    ['<a b:c="1"/>', '1:4 A prefix is used that nobody declared.'],
    ['<xmlns:a/>', '1:1 No element may be "xmlns".'],
    ['<a xmlns:xmlns="u"/>', '1:4 A namespace is declared as it may not be.'],
    ['<a xmlns="http://www.w3.org/2000/xmlns/"/>', '1:4 A namespace is declared as it may not be.'],
    ['<a xmlns:xml="u"/>', '1:4 A namespace is declared as it may not be.'],
    [
      '<a xmlns:b="http://www.w3.org/XML/1998/namespace"/>',
      '1:4 A namespace is declared as it may not be.',
    ],
    ['<a xmlns:b=""/>', '1:4 A namespace is declared as it may not be.'],
    ['<a xmlns:p="u" xmlns:q="u" p:b="1" q:b="2"/>', '1:36 An attribute stands twice.'],
    [
      `<a${Array.from({ length: 1001 }, (_, i) => ` a${i}=""`).join('')}/>`,
      '1:7894 An element has too many attributes.',
    ],
    ['<a>'.repeat(201), '1:601 The elements stand too deep inside one another.'],
  ])('%s', (input, expected) => expect(told(input)).toBe(expected));

  test('a colon or a namespace in the wrong place is a problem of namespaces', () => {
    for (const input of ['<:a/>', '<a xmlns:b=""/>', '<xmlns:a/>']) {
      expect(problem(input)).toMatch(/^namespace /u);
    }
  });
  test('a file with too many elements, and one that is too large', () => {
    expect(() => readXml('<a><b/><b/></a>', { elements: 2 })).toThrow(
      'The file has too many elements.',
    );
    expect(() => readXml('<a/>', { size: 3 })).toThrow('The file is too large.');
  });
  test('the error has a name of its own', () => {
    expect(new ReadError('syntax', 'x', 1, 1).name).toBe('ReadError');
  });

  const saying = (encoding: string, text = '') =>
    `<?xml version="1.0" encoding="${encoding}"?><a>${text}</a>`;
  const notFitting = '1:1 The bytes of the file do not fit its encoding.';
  test.each<[string, Uint8Array, string]>([
    ['UTF-8 with a wrong byte', Uint8Array.of(0x3c, 0x61, 0x3e, 0xff), notFitting],
    ['UTF-16 with half a character', Uint8Array.of(0xff, 0xfe, 0x3c), notFitting],
    [
      'UTF-16 without a mark',
      Buffer.from('<a/>', 'utf16le'),
      '1:1 UTF-16 is only read with its mark.',
    ],
    [
      'UTF-16 without a mark, the other way',
      Buffer.from('<a/>', 'utf16le').swap16(),
      '1:1 UTF-16 is only read with its mark.',
    ],
    [
      'UTF-16 that says UTF-8',
      Buffer.from(`\uFEFF${saying('UTF-8')}`, 'utf16le'),
      '1:1 The file is UTF-16 and says it is something else.',
    ],
    ['UTF-16 that says so', Buffer.from(`\uFEFF${saying('UTF-16')}`, 'utf16le'), 'read'],
    ['UTF-16 that says which', Buffer.from(`\uFEFF${saying('UTF-16LE')}`, 'utf16le'), 'read'],
    [
      'UTF-16 that says the other',
      Buffer.from(`\uFEFF${saying('UTF-16BE')}`, 'utf16le'),
      '1:1 The file is UTF-16 and says it is something else.',
    ],
    [
      'UTF-8 that says UTF-16LE',
      bytes(saying('UTF-16LE')),
      '1:1 The file is not in the encoding it names.',
    ],
    [
      'a mark of UTF-8 and another name',
      bytes(`\uFEFF${saying('ISO-8859-1')}`),
      '1:1 The file is not in the encoding it names.',
    ],
    ['a mark of UTF-8 and its name', bytes(`\uFEFF${saying('utf-8')}`), 'read'],
    [
      'an encoding nobody reads',
      bytes(saying('KOI8-R')),
      '1:1 The encoding of the file is not one that is read.',
    ],
    [
      'a declaration that is not at the start',
      bytes(` ${saying('KOI8-R')}`),
      '1:2 The XML declaration may only stand at the start.',
    ],
    [
      'blanks around the name',
      bytes(saying('KOI8-R').replace('encoding=', 'encoding = ')),
      '1:1 The encoding of the file is not one that is read.',
    ],
    ...[
      [0x20, 0xbb, 0xbf],
      [0xef, 0x20, 0xbf],
      [0xef, 0xbb, 0x20],
      [0x20, 0x20, 0xbf],
      [0xef, 0x20, 0x20],
    ].map((mark): [string, Uint8Array, string] => [
      `a mark of UTF-8 with other bytes: ${mark}`,
      Buffer.concat([Uint8Array.from(mark), bytes(saying('ISO-8859-1'))]),
      notFitting,
    ]),
    [
      'US-ASCII with more',
      Buffer.from(saying('US-ASCII', '\u0080'), 'latin1'),
      '1:1 The file says US-ASCII and holds other bytes.',
    ],
    ['a first byte of a mark alone', Uint8Array.of(0xff, 0x3c), notFitting],
    ['the other first byte alone', Uint8Array.of(0xfe, 0x3c), notFitting],
    ['a second byte of a mark alone', Uint8Array.of(0x3c, 0xfe), notFitting],
    ['the other second byte alone', Uint8Array.of(0x3c, 0xff), notFitting],
  ])('%s', (_, file, expected) => expect(told(file)).toBe(expected));
});

describe('what has to be read, also when it looks odd', () => {
  test('windows-1252, also beyond the first 8192 bytes', () => {
    const start = `<?xml version='1.0' encoding='windows-1252'?><a>${'x'.repeat(9000)}`;
    const all = Buffer.from([...Array(128).keys()].map((n) => n + 128));
    const file = Buffer.concat([Buffer.from(start), all, Buffer.from('</a>')]);
    // Written out, because TextDecoder in some versions of Node takes it for ISO-8859-1.
    const expected = `€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ${all.subarray(32).toString('latin1')}`;
    expect(textOf(readXml(file)).slice(9000)).toBe(expected);
  });
  test.each([
    `<?xml  version = '1.0'  encoding = 'a-1.B_'  standalone = 'yes' ?><a/>`,
    `<?xml\tversion="1.0"\nstandalone="no"?><a/>`,
    `<?xml version="1.05"?><a/>`,
    `<?xml version='1.05'?><a/>`,
    '<?xmlish?><a/>',
    '<!--1--> <?b?>\n<a/> <!--2--><?c d?> ',
    '<a><!----></a >',
    '<a><!--->--></a>',
    '<a b = "1"\n/>',
    '<a xml:lang="en"/>',
    '<a xmlns:xml="http://www.w3.org/XML/1998/namespace"/>',
    '<a xmlns:p="u" xmlns=""/>',
  ])('%s', (input) => expect(readXml(input).name).toBe('a'));
  test.each([
    `<?xml version="1.0"encoding="UTF-8"?><a/>`,
    `<?xml version="1.0" encoding=""?><a/>`,
    `<?xml version="1.0" encoding='1'?><a/>`,
    `<?xml version="1.0" standalone="maybe"?><a/>`,
    `<?xml version="1.0" standalone='maybe'?><a/>`,
    `<?xml version="1." ?><a/>`,
    `<?xml version='1.' ?><a/>`,
    `<?xml?><a/>`,
  ])('and refuses %s', (input) => {
    expect(problem(input)).toBe('syntax 1:1');
  });
  test('the last character there is, and names from every range', () => {
    expect(textOf(readXml('<a>&#x10FFFF;&#1114111;</a>'))).toBe('\u{10FFFF}\u{10FFFF}');
    for (const name of [
      'É',
      'Ω',
      '\u200C',
      '⁰',
      'Ⰰ',
      '中',
      '\uFDF0',
      '𐀀',
      'a\u00B7',
      'a\u0300',
      'a\u203F',
      'a.1-_',
    ]) {
      expect(readXml(`<${name}/>`).name).toBe(name);
    }
    for (const name of ['\u00D7', '\u037E', '\u2000', '\uFFFE', '-a', '1']) {
      expect(problem(`<${name}/>`)).toBe('syntax 1:2');
    }
  });
  test('two CDATA pieces side by side, and brackets at their ends', () => {
    expect(readXml('<a><![CDATA[1]]><![CDATA[]]><![CDATA[]2]]]></a>').children).toEqual(['1]2]']);
  });
  test('an element without text has no children, and without a namespace an empty one', () => {
    expect(readXml('<a/>').namespace).toBe('');
    expect(readXml('<a><!--1--><![CDATA[]]></a>').children).toEqual([]);
    expect(readXml('<a><b/><c/></a>').children).toHaveLength(2);
  });
  test('a default namespace that is taken back, and one that ends with its element', () => {
    const root = readXml('<a xmlns="u"><b xmlns=""><c/></b><d/><p:e xmlns:p="v"/></a>');
    expect(elements(root).map(({ namespace }) => namespace)).toEqual(['u', '', '', 'u', 'v']);
    expect(problem('<a><b xmlns:p="v"></b><p:c/></a>')).toBe('namespace 1:23');
    expect(
      readXml('<a xml:lang="en"/>').attributes.get('{http://www.w3.org/XML/1998/namespace}lang'),
    ).toBe('en');
  });
  test('lines and columns after line ends of every kind', () => {
    const root = readXml('<a>\r\n<b/>\r  <c/>\n\n<d/></a>');
    expect(elements(root).map(({ line, column }) => [line, column])).toEqual([
      [1, 1],
      [2, 1],
      [3, 3],
      [5, 1],
    ]);
    expect(problem('<a>\n\n1 &</a>')).toBe('syntax 3:3');
    expect(problem('<a>\n&')).toBe('syntax 2:1');
  });
});
