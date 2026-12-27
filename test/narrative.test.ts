import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { readNarrative } from '../src/core/narrative.ts';
import type { Block, Inline } from '../src/core/types.ts';
import { readXml } from '../src/core/xml.ts';
import { count, pieces } from './support.ts';

function read(inside: string) {
  const text = readXml(`<text xmlns="urn:hl7-org:v3">${inside}</text>`);
  return readNarrative(
    text,
    new Map([
      ['f1', 1],
      ['f2', 2],
    ]),
  );
}
const plain = (text: string): Inline => ({ kind: 'text', text, styles: [], revised: null });
const paragraph = (...content: Inline[]): Block => ({ kind: 'paragraph', caption: [], content });

describe('blocks', () => {
  test('text without a paragraph becomes one, blank text becomes nothing', () => {
    expect(read('Dark stools.').content).toEqual([paragraph(plain('Dark stools.'))]);
    expect(read(' \n\t ').content).toEqual([]);
    expect(read('one<paragraph>two</paragraph>three').content).toEqual([
      paragraph(plain('one')),
      paragraph(plain('two')),
      paragraph(plain('three')),
    ]);
  });

  test('blanks are folded, but not lost between words', () => {
    expect(pieces(read('a\n\t b <content>c</content> d').content)).toEqual(['a b c d']);
    expect(read('a\n\t b').content).toEqual([paragraph(plain('a b'))]);
  });

  test('styles add up; styles we do not know are ignored', () => {
    const { content, notices } = read(
      '<content styleCode="Bold Italics">a<content styleCode="Underline Bold xMyStyle">b</content></content>',
    );
    expect(content).toEqual([
      paragraph(
        { kind: 'text', text: 'a', styles: ['bold', 'italics'], revised: null },
        { kind: 'text', text: 'b', styles: ['bold', 'italics', 'underline'], revised: null },
      ),
    ]);
    expect(notices).toEqual([]);
  });

  test('sub, sup and revised text', () => {
    expect(read('H<sub>2</sub>O<sup>+</sup>').content).toEqual([
      paragraph(
        plain('H'),
        { kind: 'text', text: '2', styles: ['sub'], revised: null },
        plain('O'),
        { kind: 'text', text: '+', styles: ['sup'], revised: null },
      ),
    ]);
    expect(read('<content revised="delete">old</content>').content).toEqual([
      paragraph({ kind: 'text', text: 'old', styles: [], revised: 'delete' }),
    ]);
  });

  test('lists, ordered or not, inside each other and with captions', () => {
    const { content } = read(
      '<list listType="ordered"><caption>Plan</caption><item>a<list><item>b</item></list></item></list>',
    );
    expect(content).toEqual([
      {
        kind: 'list',
        ordered: true,
        caption: [plain('Plan')],
        items: [
          [
            paragraph(plain('a')),
            { kind: 'list', ordered: false, caption: [], items: [[paragraph(plain('b'))]] },
          ],
        ],
      },
    ]);
  });

  test('tables: head, body, foot, header cells, spans', () => {
    const { content } = read(`<table><caption>Labs</caption>
      <thead><tr><th colspan="2">Test</th></tr></thead>
      <tfoot><tr><td>end</td></tr></tfoot>
      <tbody><tr><th rowspan="2">Hb</th><td><paragraph>13.2</paragraph></td></tr></tbody></table>`);
    const cell = (text: string, header = false, columnSpan = 1, rowSpan = 1) => ({
      header,
      columnSpan,
      rowSpan,
      content: [paragraph(plain(text))],
    });
    expect(content).toEqual([
      {
        kind: 'table',
        caption: [plain('Labs')],
        head: [[cell('Test', true, 2)]],
        foot: [[cell('end')]],
        body: [[cell('Hb', true, 1, 2), cell('13.2')]],
      },
    ]);
  });

  test.each(['0', '-1', 'x', '1e9', '99999999999999999999'])(
    'a span of %s is 1 or at most 1000',
    (span) => {
      const [table] = read(`<table><tr><td colspan="${span}">a</td></tr></table>`).content;
      const width = table?.kind === 'table' ? (table.body[0]?.[0]?.columnSpan ?? 0) : 0;
      expect(width).toBeGreaterThanOrEqual(1);
      expect(width).toBeLessThanOrEqual(1000);
    },
  );

  test('line breaks and footnotes', () => {
    expect(read('a<br/>b').content).toEqual([paragraph(plain('a'), { kind: 'break' }, plain('b'))]);
    const { content } = read('x<footnoteRef IDREF="f2"/><footnote ID="f1">note</footnote>');
    expect(content).toEqual([
      paragraph(plain('x'), { kind: 'footnoteRef', number: 2 }),
      { kind: 'footnote', number: 1, content: [paragraph(plain('note'))] },
    ]);
    expect(read('<footnoteRef IDREF="gone"/>').notices).toMatchObject([
      { kind: 'brokenReference' },
    ]);
  });
});

describe('what is not shown is said', () => {
  test('a link is text; its address is named and never followed', () => {
    const { content, notices } = read('<linkHtml href="https://example.com/a">our site</linkHtml>');
    expect(content).toEqual([paragraph(plain('our site'))]);
    expect(notices).toEqual([
      {
        kind: 'notShown',
        line: 1,
        column: 30,
        message: 'A link is shown as text only. It leads to: https://example.com/a',
      },
    ]);
    expect(read('<linkHtml href="#part2">see there</linkHtml>').notices).toEqual([]);
  });
  test('a picture', () => {
    const { content, notices } = read(
      '<renderMultiMedia referencedObject="MM1"><caption>Left hand</caption></renderMultiMedia>',
    );
    expect(pieces(content)).toEqual(['Left hand']);
    expect(notices).toMatchObject([{ kind: 'notShown', message: 'A picture is not shown.' }]);
  });
  test('an element that does not belong here: its words stay, script text too', () => {
    const { content, notices } = read(
      'a<script>alert(1)</script><p>b</p><img src="https://example.com/x.png" onerror="x()"/>',
    );
    expect(pieces(content).join(' ')).toContain('alert(1)');
    expect(JSON.stringify(content)).not.toMatch(/onerror|example\.com/u);
    expect(notices.map(({ kind, message }) => `${kind}: ${message}`)).toEqual([
      'notShown: "script" does not belong in the text of a section. Only its words are shown.',
      'notShown: "p" does not belong in the text of a section. Only its words are shown.',
      'notShown: "img" does not belong in the text of a section. Only its words are shown.',
    ]);
  });
  test('text outside the cells of a table and outside the items of a list', () => {
    const { content, notices } = read('<table>lost<tr>too<td>a</td></tr></table>');
    expect(pieces(content)).toEqual(['a']);
    expect(notices).toHaveLength(2);
    expect(notices[0]).toMatchObject({
      kind: 'notShown',
      message: 'Text outside the cells of a table is not shown: "lost"',
    });
    expect(read('<list>lost<item>a</item></list>').notices[0]?.message).toBe(
      'Text outside the items of a list is not shown: "lost"',
    );
  });
});

test('no word is lost, whatever stands inside what', () => {
  const names = [
    'content',
    'paragraph',
    'list',
    'item',
    'table',
    'tbody',
    'tr',
    'td',
    'caption',
    'br',
    'sub',
    'foo',
  ];
  const { tree } = fc.letrec<{ tree: string }>((tie) => ({
    tree: fc.oneof(
      { maxDepth: 5 },
      fc.nat({ max: 99 }).map((n) => ` w${n} `),
      fc
        .tuple(fc.constantFrom(...names), fc.array(tie('tree'), { maxLength: 4 }))
        .map(([name, inside]) => `<${name}>${inside.join('')}</${name}>`),
    ),
  }));
  const words = (text: string) => (text.match(/w\d+/gu) ?? []).sort();
  fc.assert(
    fc.property(fc.array(tree, { maxLength: 5 }), (parts) => {
      const { content, notices } = read(parts.join(''));
      const shown = pieces(content).join(' ');
      const said = notices.map(({ message }) => message).join(' ');
      expect(words(`${shown} ${said}`)).toEqual(words(parts.join('')));
      expect(count(content).cells).toBeGreaterThanOrEqual(0);
    }),
    { numRuns: 500 },
  );
});

describe('blanks and pieces, as they are given back', () => {
  const look = (inside: string) =>
    read(inside).content.map((block) =>
      block.kind === 'paragraph'
        ? block.content.map((piece) => (piece.kind === 'text' ? piece.text : piece.kind))
        : block.kind,
    );
  test.each([
    ['blanks at both ends go', ' a  b\u00a0 ', [['a b']]],
    ['one blank stays between pieces', '<sub>a </sub> b', [['a ', 'b']]],
    ['a piece of blanks only goes', '<sub>a</sub> <sup> </sup>', [['a']]],
    ['blanks around a line break go', 'a <br/> b', [['a', 'break', 'b']]],
    ['also when a piece was only that blank', '<sub>a</sub> <br/>b', [['a', 'break', 'b']]],
    [
      'a footnote mark keeps the blanks beside it',
      'a <footnoteRef IDREF="f1"/> b',
      [['a ', 'footnoteRef', ' b']],
    ],
    ['line breaks alone are nothing', '<br/><br/>', []],
    [
      'the same look is one piece',
      'a<content>b</content><content styleCode="x">c</content>',
      [['abc']],
    ],
    ['another style is another piece', 'a<sub>b</sub>', [['a', 'b']]],
    ['a revision is another piece', 'a<content revised="insert">b</content>', [['a', 'b']]],
  ])('%s', (_, inside, expected) => {
    expect(look(inside)).toEqual(expected);
  });
  test('elements of another namespace are not taken for ours', () => {
    const other = 'xmlns="urn:other"';
    const { content, notices } = read(`<list ${other}><item>a</item></list>`);
    expect(content).toEqual([paragraph(plain('a'))]);
    expect(notices).toHaveLength(2);
    expect(read(`<list><caption ${other}>b</caption></list>`).content).toMatchObject([
      { caption: [], items: [[paragraph(plain('b'))]] },
    ]);
  });
  test('every style and span', () => {
    expect(read('<content styleCode="Emphasis">a</content>').content).toMatchObject([
      { content: [{ styles: ['emphasis'] }] },
    ]);
    const spans = ['12', '1000', '1001', '01000', 'x12', '12x'].map((span) => {
      const [table] = read(`<table><tr><td rowspan="${span}">a</td></tr></table>`).content;
      return table?.kind === 'table' && table.body[0]?.[0]?.rowSpan;
    });
    expect(spans).toEqual([12, 1000, 1, 1, 1, 1]);
  });
  test('a footnote nobody numbered', () => {
    expect(read('<footnote ID="new">a</footnote>').content).toMatchObject([{ number: 0 }]);
  });
});

describe('what stands where it does not belong', () => {
  /** The words by row or item, and what is said. */
  const shape = (inside: string) => {
    const { content, notices } = read(inside);
    const words = content.map((block) => {
      if (block.kind === 'list')
        return { caption: block.caption.length, items: block.items.map(pieces) };
      if (block.kind !== 'table') return pieces([block]);
      const rows = (part: typeof block.body) =>
        part.map((row) => row.map((c) => pieces(c.content).join()));
      return { head: rows(block.head), body: rows(block.body), foot: rows(block.foot) };
    });
    return [...words, ...notices.map(({ message }) => message)];
  };
  const alien = (name: string) =>
    `"${name}" does not belong in the text of a section. Only its words are shown.`;
  const outside = (text: string) => `Text outside the cells of a table is not shown: "${text}"`;
  const body = (...rows: string[][]) => ({ head: [], body: rows, foot: [] });
  test.each<[string, string, unknown[]]>([
    [
      'blanks between items and rows',
      '<list> <item>a</item> </list><table> <tr> <td>b</td> </tr> </table>',
      [{ caption: 0, items: [['a']] }, body(['b'])],
    ],
    [
      'another element as an item',
      '<list><paragraph>a</paragraph><item>b</item></list>',
      [{ caption: 0, items: [['a'], ['b']] }, alien('paragraph')],
    ],
    [
      'an item of another namespace',
      '<list><item xmlns="urn:x">a</item></list>',
      [{ caption: 0, items: [['a']] }, alien('item')],
    ],
    [
      'a line break between items',
      '<list><br/><item>a</item></list>',
      [{ caption: 0, items: [['a']] }],
    ],
    [
      'a line break with words between items',
      '<list><br>a</br></list>',
      [{ caption: 0, items: [['a']] }, alien('br')],
    ],
    [
      'an empty paragraph between items',
      '<list><paragraph/></list>',
      [{ caption: 0, items: [[]] }, alien('paragraph')],
    ],
    [
      'a caption of a list with more than a line',
      '<list><caption>a<paragraph>b</paragraph></caption><item>c</item></list>',
      [{ caption: 1, items: [['c']] }, ['b']],
    ],
    [
      'a caption of a table with more than a line',
      '<table><caption>a<paragraph>b</paragraph></caption></table>',
      [body(), ['b']],
    ],
    [
      'a wrapper around rows',
      '<table><content><tr><td>a</td></tr></content></table>',
      [body(['a']), alien('content')],
    ],
    [
      'a wrapper around a part',
      '<table><content>w<thead><tr><td>a</td></tr></thead></content></table>',
      [{ head: [['a']], body: [], foot: [] }, alien('content'), outside('w')],
    ],
    [
      'a wrapper around cells',
      '<table><tr><content><td>a</td><th>b</th></content></tr></table>',
      [body(['a', 'b']), alien('content')],
    ],
    [
      'wrappers around tbody and tfoot',
      '<table><a><tbody><tr><td>a</td></tr></tbody></a><b><tfoot><tr><td>b</td></tr></tfoot></b></table>',
      [{ head: [], body: [['a']], foot: [['b']] }, alien('a'), alien('b')],
    ],
    [
      'a wrapper around a header cell only',
      '<table><tr><a><th>a</th></a></tr></table>',
      [body(['a']), alien('a')],
    ],
    [
      'words in a wrapper without cells',
      '<table><content>a</content><tr><content>b</content></tr></table>',
      [body([]), outside('a'), outside('b')],
    ],
    [
      'an empty wrapper, and a line break',
      '<table><content/><br/></table>',
      [body(), alien('content')],
    ],
    [
      'columns',
      '<table><colgroup><col/></colgroup><col/><tr><td>a</td></tr></table>',
      [body(['a'])],
    ],
    [
      'words in columns',
      '<table><colgroup>a</colgroup><col>b</col></table>',
      [body(), outside('a'), outside('b')],
    ],
    ['cells outside a row', '<table><td>a</td></table>', [body(), outside('a')]],
    [
      'a cell of another namespace',
      '<table><tr><td xmlns="urn:x">a</td></tr></table>',
      [body([]), outside('a')],
    ],
    [
      'rows of another namespace',
      '<table><tr xmlns="urn:x">a</tr></table>',
      [body(), outside('a')],
    ],
    ['a row in a row', '<table><tr><tr><td>a</td></tr></tr></table>', [body(['a']), alien('tr')]],
    [
      'a head in a body',
      '<table><tbody><thead><tr><td>a</td></tr></thead></tbody></table>',
      [{ head: [['a']], body: [], foot: [] }],
    ],
    ['words in a footnote mark', 'a<footnoteRef IDREF="f1">b</footnoteRef>', [['a[1]b']]],
    [
      'a footnote mark that names nothing',
      '<footnoteRef/>',
      [['[]'], 'A footnote mark points to a footnote that is not in the file: ""'],
    ],
    ['a link without an address', '<linkHtml>a</linkHtml>', [['a']]],
  ])('%s', (_, inside, expected) => expect(shape(inside)).toEqual(expected));

  const caption = (text: string) => ({ kind: 'paragraph', caption: [plain(text)] });
  test.each<[string, string, unknown[]]>([
    [
      'of a paragraph',
      '<paragraph><caption>a</caption>b</paragraph>',
      [{ ...caption('a'), content: [plain('b')] }],
    ],
    [
      'of an empty paragraph',
      '<paragraph><caption>a</caption></paragraph>',
      [{ ...caption('a'), content: [] }],
    ],
    [
      'of a paragraph that starts with a list',
      '<paragraph><caption>a</caption><list/></paragraph>',
      [{ ...caption('a'), content: [] }, { kind: 'list' }],
    ],
    [
      'of a paragraph in a paragraph',
      '<paragraph><caption>a</caption><paragraph><caption>b</caption>c</paragraph></paragraph>',
      [
        { ...caption('a'), content: [] },
        { ...caption('b'), content: [plain('c')] },
      ],
    ],
    [
      'with more than a line',
      '<paragraph><caption>a<paragraph>c</paragraph></caption>b</paragraph>',
      [{ ...caption('a'), content: [plain('b')] }, paragraph(plain('c'))],
    ],
    [
      'that holds a list only',
      '<paragraph><caption><list/></caption>b</paragraph>',
      [paragraph(plain('b')), { kind: 'list' }],
    ],
  ])('a caption %s', (_, inside, expected) => {
    const { content } = read(inside);
    expect(content).toMatchObject(expected);
    expect(content).toHaveLength(expected.length);
  });
  test('no caption leaves no empty line', () => {
    expect(read('<paragraph><list/></paragraph>').content).toMatchObject([{ kind: 'list' }]);
  });
  test('a caption of an item', () => {
    const { content } = read(
      '<list><item><caption>a<paragraph>b</paragraph></caption>c</item><item>d</item></list>',
    );
    expect(content).toMatchObject([
      {
        items: [
          [{ ...caption('a'), content: [] }, paragraph(plain('b')), paragraph(plain('c'))],
          [paragraph(plain('d'))],
        ],
      },
    ]);
  });
});
