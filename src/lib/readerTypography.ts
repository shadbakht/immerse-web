// Reader typography — the single source of truth for both platforms.
//
// ⚠️ THIS FILE IS A MIRROR of Immerse/src/config/readerTypography.ts. Keep them
// byte-identical below this header: a value that differs between them is a book
// that looks different on the phone and the laptop, which is exactly what this
// work exists to fix. It is duplicated rather than shared because the two apps
// are separate repos with separate deploys — the same reason @immerse/i18n is a
// published package and not a path import.
//
// What lives where:
//   • `fontSize` stays in `profiles.font_size`. It predates this module, it is
//     already synced, and it drives quote text on every OTHER screen too — the
//     reader is not its only consumer.
//   • Everything else lives in `profiles.reader_prefs` (jsonb), mirrored to
//     localStorage here and AsyncStorage on mobile. One column rather than ten,
//     because these are a set: they are read together, written together, and
//     only ever mean anything together.

export type Typeface = 'literata' | 'charis' | 'ebgaramond' | 'system';
export type LineSpacing = 'tight' | 'normal' | 'relaxed' | 'loose';
export type Margins = 'full' | 'narrow' | 'normal' | 'wide';
export type ParagraphStyle = 'spaced' | 'indented';
export type ReaderThemeKey = 'light' | 'sepia' | 'quiet' | 'dark' | 'night' | 'system';

export interface ReaderPrefs {
  typeface: Typeface;
  lineSpacing: LineSpacing;
  margins: Margins;
  justify: boolean;
  paragraphStyle: ParagraphStyle;
  letterSpacing: number;          // em, applied to body text
  wordSpacing: number;            // em
  weight: number;                 // variable-font weight axis
  theme: ReaderThemeKey;
  showParagraphNumbers: boolean;
  scriptFaceArabic: string;   // key within SCRIPT_FACES.arabic
  scriptFaceCjk: string;      // key within SCRIPT_FACES.cjk
  scriptFacePersian: string;  // key within SCRIPT_FACES.persian
}

// ⚠️ NEVER give profiles.reader_prefs a DB default. NULL means "this user has
// never chosen", which is what tells the first device to seed it — the same
// rule that governs ui_language/content_language. A default would make a
// never-touched account indistinguishable from a deliberate reset.
export const DEFAULT_READER_PREFS: ReaderPrefs = {
  typeface: 'literata',
  lineSpacing: 'normal',
  margins: 'normal',
  justify: false,
  paragraphStyle: 'spaced',
  letterSpacing: 0,
  wordSpacing: 0,
  weight: 400,
  theme: 'system',
  showParagraphNumbers: true,
  scriptFaceArabic: 'amiri',
  scriptFaceCjk: 'lxgw',
  scriptFacePersian: 'amiri',
};

// ── Typefaces ────────────────────────────────────────────────────────────────
// `files` are the woff2 basenames in assets/fonts (mobile) / public/fonts (web).
// `stack` is the CSS font-family list. It ALWAYS ends in a generic serif: the
// corpus contains 22 Hebrew letters that no face here covers (see
// assets/fonts/README.md), and a graceful fallback beats tofu.

export interface TypefaceDef {
  key: Typeface;
  /**
   * Shown in the picker. A typeface name is a proper noun, so it is NOT
   * translated — "Literata" is Literata in every language. Empty when the name
   * is an ordinary word instead; see `labelKey`.
   */
  label: string;
  /** Set when the name IS translatable ("System"). Wins over `label`. */
  labelKey?: string;
  /** i18n key for the one-line description under the name. */
  blurbKey: string;
  family: string;
  files: { roman?: string; italic?: string; bold?: string; boldItalic?: string };
  /** Variable weight range, or null for the static 4-cut family. */
  weightAxis: [number, number] | null;
  stack: string;
  /**
   * Applied to the user's chosen px size before it reaches the page. `1` (the
   * default, so most faces omit this) means "this face's x-height at size N
   * reads like the others' at size N" — that's true of Literata and Charis
   * SIL, but NOT of an old-style Garamond. Measured directly from each
   * bundled font's own OS/2 table (fontTools, `sxHeight / unitsPerEm`), not
   * eyeballed: Literata 0.507, Charis SIL 0.482, EB Garamond 0.400 — EB
   * Garamond's lowercase letters are ~21% shorter than Literata's at an
   * identical nominal size, which is what "the largest size still reads like
   * everyone else's medium" actually was.
   *
   * Mirror of src/config/readerTypography.ts on the mobile repo — keep the
   * value in step there too.
   */
  sizeMultiplier?: number;
}

export const TYPEFACES: TypefaceDef[] = [
  {
    key: 'literata',
    label: 'Literata',
    blurbKey: 'appearance.typefaceLiterataBlurb',
    family: 'Literata',
    files: { roman: 'literata-roman.woff2', italic: 'literata-italic.woff2' },
    weightAxis: [200, 900],
    stack: `'Literata', Georgia, serif`,
  },
  {
    key: 'charis',
    label: 'Charis',
    blurbKey: 'appearance.typefaceCharisBlurb',
    family: 'Charis SIL',
    files: {
      roman: 'charis-regular.woff2',
      italic: 'charis-italic.woff2',
      bold: 'charis-bold.woff2',
      boldItalic: 'charis-bolditalic.woff2',
    },
    weightAxis: null,
    stack: `'Charis SIL', Charter, Georgia, serif`,
  },
  {
    key: 'ebgaramond',
    label: 'EB Garamond',
    blurbKey: 'appearance.typefaceGaramondBlurb',
    family: 'EB Garamond',
    files: { roman: 'ebgaramond-roman.woff2', italic: 'ebgaramond-italic.woff2' },
    weightAxis: [400, 800],
    stack: `'EB Garamond', Garamond, Georgia, serif`,
    // 0.507 / 0.400 — see sizeMultiplier's own doc comment for how this was
    // measured. Brings EB Garamond's x-height at any given size step up to
    // what Literata's already looks like at that same step.
    sizeMultiplier: 1.27,
  },
  {
    key: 'system',
    label: '',
    labelKey: 'appearance.typefaceSystem',
    blurbKey: 'appearance.typefaceSystemBlurb',
    family: '',
    files: {},
    weightAxis: null,
    stack: `Georgia, 'Times New Roman', serif`,
  },
];

// Script faces are chosen per book by the book's language, then per library by
// the reader (Appearance shows the set for the selected content language).
// A LIST per script: index 0 is the default. unicodeRange is per script and
// shared by that script's faces.
export interface ScriptFaceDef {
  key: string;
  label: string;            // proper noun — never translated
  blurbKey: string;         // i18n key for the one-line description
  family: string;
  files: { roman: string; bold?: string; italic?: string };
  unicodeRange: string;
  /**
   * Per-FACE apparent-size correction, on top of the per-SCRIPT
   * SCRIPT_SIZE_SCALE — the alternate face for a script can sit larger or
   * smaller on the line than that script's default. Same contract as
   * TypefaceDef.sizeMultiplier, normalised to the script's default face
   * (index 0, so it is `1`/omitted). It is applied by `scriptFaceScale` →
   * `buildThemePayload` (mobile) / `applyReaderPrefs` (web).
   *
   * Amiri vs Scheherazade New and LXGW WenKai vs Noto Serif SC are left unset:
   * measured from each bundled woff2's own glyph metrics, they differ by less
   * than the ~5% at which the Latin side leaves Charis SIL uncorrected.
   *
   * IranNastaliq is also left unset — a reliable glyph-metric comparison
   * against Amiri/Scheherazade wasn't achievable (their scripts sit on a
   * level baseline; IranNastaliq's doesn't, so a simple bounding-box ratio
   * isn't a fair comparison), so this was checked on-device instead: user
   * confirmed 2026-09-13 that IranNastaliq's apparent size on web reads fine
   * against the Latin/Naskh faces at the default size. No correction needed.
   *
   * Set a value here (with an on-device check) if a real difference is
   * confirmed for any face — the plumbing composes it immediately.
   */
  sizeMultiplier?: number;
}

export const SCRIPT_FACES: Record<'arabic' | 'persian' | 'cjk', ScriptFaceDef[]> = {
  arabic: [
    {
      key: 'amiri',
      label: 'Amiri',
      blurbKey: 'appearance.faceAmiriBlurb',
      family: 'Amiri',
      files: { roman: 'amiri-roman.woff2', bold: 'amiri-bold.woff2', italic: 'amiri-italic.woff2' },
      unicodeRange: 'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF',
    },
    {
      key: 'scheherazade',
      label: 'Scheherazade New',
      blurbKey: 'appearance.faceScheherazadeBlurb',
      family: 'Scheherazade New',
      files: { roman: 'scheherazade-regular.woff2', bold: 'scheherazade-bold.woff2' },
      unicodeRange: 'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF',
    },
  ],
  // Persian gets its own list, not a 3rd entry appended to `arabic` — Nastaliq
  // is the Persian literary hand and is not how Arabic or Urdu books are
  // normally set, so it should never appear as an option for those. Amiri and
  // Scheherazade New are repeated here (same families, same files) so a
  // Persian reader keeps the Naskh choice too; `scriptFaceFor` is what keeps
  // Arabic/Urdu books routed to the `arabic` list instead of this one.
  persian: [
    {
      key: 'amiri',
      label: 'Amiri',
      blurbKey: 'appearance.faceAmiriBlurb',
      family: 'Amiri',
      files: { roman: 'amiri-roman.woff2', bold: 'amiri-bold.woff2', italic: 'amiri-italic.woff2' },
      unicodeRange: 'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF',
    },
    {
      key: 'scheherazade',
      label: 'Scheherazade New',
      blurbKey: 'appearance.faceScheherazadeBlurb',
      family: 'Scheherazade New',
      files: { roman: 'scheherazade-regular.woff2', bold: 'scheherazade-bold.woff2' },
      unicodeRange: 'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF',
    },
    {
      key: 'irannastaliq',
      label: 'IranNastaliq',
      blurbKey: 'appearance.faceIranNastaliqBlurb',
      family: 'IranNastaliq',
      files: { roman: 'irannastaliq-regular.woff2' },
      unicodeRange: 'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF',
    },
  ],
  cjk: [
    {
      key: 'lxgw',
      label: 'LXGW WenKai',
      blurbKey: 'appearance.faceLxgwBlurb',
      family: 'LXGW WenKai',
      files: { roman: 'lxgw-wenkai-regular.woff2', bold: 'lxgw-wenkai-bold.woff2' },
      unicodeRange:
        'U+2E80-2EFF, U+3000-303F, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF',
    },
    {
      key: 'noto-serif-sc',
      label: 'Noto Serif SC',
      blurbKey: 'appearance.faceNotoSerifScBlurb',
      family: 'Noto Serif SC',
      files: { roman: 'noto-serif-sc.woff2' },
      unicodeRange:
        'U+2E80-2EFF, U+3000-303F, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF',
    },
  ],
};

/** Which script a book's / library's language needs, or null for Latin. */
export function scriptFaceFor(language: string | null | undefined):
    keyof typeof SCRIPT_FACES | null {
  const l = (language ?? '').toLowerCase();
  if (l.startsWith('fa')) return 'persian';
  if (l.startsWith('ar') || l.startsWith('ur')) return 'arabic';
  if (l.startsWith('zh') || l.startsWith('ja') || l.startsWith('ko')) return 'cjk';
  return null;
}

/** That script's face list, or null for Latin / unknown. */
export function scriptFacesFor(language: string | null | undefined): ScriptFaceDef[] | null {
  const s = scriptFaceFor(language);
  return s ? SCRIPT_FACES[s] : null;
}

/** The valid face key for a script, falling back to the list default (index 0). */
export function resolveScriptFaceKey(
  script: keyof typeof SCRIPT_FACES,
  key: string | null | undefined,
): string {
  const list = SCRIPT_FACES[script];
  return list.some(f => f.key === key) ? (key as string) : list[0].key;
}

/** CSS font-family stack for a resolved script face: the family then a generic serif. */
export function scriptFaceStack(
  script: keyof typeof SCRIPT_FACES,
  key: string | null | undefined,
): string {
  const resolved = resolveScriptFaceKey(script, key);
  const def = SCRIPT_FACES[script].find(f => f.key === resolved)!;
  return `'${def.family}', serif`;
}

// ── Per-script apparent-size correction ──────────────────────────────────────
// At an identical nominal size, Perso-Arabic script occupies a shorter
// meaningful band with lighter strokes than Latin, so it reads smaller; Han
// glyphs fill the em but their internal detail muddies at small sizes. This
// multiplier brings both back toward parity with Latin. Keyed off SCRIPT (via
// scriptFaceFor), so it stays consistent with the per-book script face.
// Cyrillic tracks Latin and needs nothing. Starting values — confirmed on a
// Pixel 8 and an iPhone; see
// docs/superpowers/plans/2026-09-07-library-depth-and-script-sizing.md.
//
// INVARIANT: every key of SCRIPT_FACES must have an entry here — use 1.0 for
// "no correction needed" — and scriptOf's regex chain must gain a matching
// branch for any new script in tandem, or a string in that script silently
// falls through to null / no correction.
export const SCRIPT_SIZE_SCALE: Record<keyof typeof SCRIPT_FACES, number> = {
  arabic: 1.15,
  persian: 1.15,
  cjk: 1.05,
};

/** Apparent-size multiplier for a book's language. 1 = no correction. */
export function scriptScale(language: string | null | undefined): number {
  const s = scriptFaceFor(language);
  return s ? SCRIPT_SIZE_SCALE[s] : 1;
}

/**
 * Per-FACE apparent-size correction for the reader's chosen script face on a
 * book — composes multiplicatively with `scriptScale` (the per-SCRIPT one).
 * Returns 1 for a Latin/unknown language or a face with no `sizeMultiplier`.
 * See ScriptFaceDef.sizeMultiplier — every current face returns 1.
 */
export function scriptFaceScale(
  prefs: Pick<ReaderPrefs, 'scriptFaceArabic' | 'scriptFaceCjk' | 'scriptFacePersian'>,
  language: string | null | undefined,
): number {
  const script = scriptFaceFor(language);
  if (!script) return 1;
  const key = script === 'persian' ? prefs.scriptFacePersian
    : script === 'arabic' ? prefs.scriptFaceArabic : prefs.scriptFaceCjk;
  const def = SCRIPT_FACES[script].find(f => f.key === resolveScriptFaceKey(script, key));
  return def?.sizeMultiplier ?? 1;
}

/**
 * Whether a book's script joins its letters (Perso-Arabic) and so cannot
 * tolerate the reader's decorative heading letter-spacing. See mobile's own
 * copy of this function for the full 2026-09-16 diagnosis (a per-face "GPOS
 * cursive attachment" theory, based on a desktop-Chromium repro, was wrong —
 * a real device showed the same break in a plain Naskh face). CJK is
 * untouched — Han glyphs don't join.
 */
export function scriptNeedsHeadingLetterSpacingDisabled(
  language: string | null | undefined,
): boolean {
  const script = scriptFaceFor(language);
  return script === 'persian' || script === 'arabic';
}

// Chrome text at Arabic/Persian UI sizes reads smaller than Latin at the same
// px — the same reason SCRIPT_SIZE_SCALE.arabic exists for reader CONTENT.
// Gentler than the reader's 1.15: chrome is short labels and the system Arabic
// UI face (SF Arabic / Roboto) is already fairly generous. Keyed off the UI
// language, NOT the content language or a book.
export const UI_SCRIPT_SCALE: Record<string, number> = { ar: 1.08, fa: 1.08 };

/** Chrome font-size multiplier for a UI language. 1 = no correction. */
export function uiScriptScale(uiLanguage: string | null | undefined): number {
  const base = (uiLanguage ?? '').toLowerCase().split('-')[0];
  return UI_SCRIPT_SCALE[base] ?? 1;
}

// Arabic = U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF
// (matches SCRIPT_FACES.arabic.unicodeRange). Escape form, not literal glyphs,
// so this block copies byte-for-byte into the web mirror with no mojibake risk.
const ARABIC_TEXT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
// CJK text: Han ideograph blocks (U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF) plus
// Kana (U+3040-30FF) and Hangul syllables (U+AC00-D7AF), kept in step with
// scriptFaceFor routing 'ja'/'ko' to the 'cjk' face. Still deliberately
// omits the CJK punctuation / fullwidth blocks in SCRIPT_FACES.cjk.unicodeRange
// — punctuation alone must not classify a string as CJK; Kana and Hangul are
// included on purpose.
const CJK_TEXT_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;

/**
 * The script of a user-typed string (a compilation name) — for rows that carry
 * no language metadata. Detects Perso-Arabic, or CJK (Han / Kana / Hangul).
 * First non-Latin script present wins; a Latin- or Cyrillic-only string
 * returns null.
 */
export function scriptOf(
  text: string | null | undefined,
): keyof typeof SCRIPT_FACES | null {
  if (!text) return null;
  if (ARABIC_TEXT_RE.test(text)) return 'arabic';
  if (CJK_TEXT_RE.test(text)) return 'cjk';
  return null;
}

/** scriptScale for a user-typed string (compilation headings). */
export function scriptScaleForText(text: string | null | undefined): number {
  const s = scriptOf(text);
  return s ? SCRIPT_SIZE_SCALE[s] : 1;
}

// ── Tree depth hierarchy ────────────────────────────────────────────────────
// Library / Compilation trees recede with depth by WEIGHT and colour, never
// size. Weight ramp is shared so mobile and web can't drift; colour is a
// semantic role each platform resolves to its own token:
//   depth 0 → weight TREE_DEPTH_WEIGHT[0], colour = textPrimary
//   depth 1 → weight TREE_DEPTH_WEIGHT[1], colour = textSecondary
//   depth ≥2 → weight TREE_DEPTH_WEIGHT[2], colour = textSecondary
// Colour deliberately stops at textSecondary — textMuted is too faint for a
// category name.
// TREE_DEPTH_COLOR_ROLE / treeDepthColorRole express that depth→colour mapping
// as shared code alongside the weight ramp, so the two platforms can't drift.
export const TREE_DEPTH_WEIGHT = [600, 500, 400] as const;

/** Font weight for a tree row at the given depth (clamped to the last tier). */
export function treeDepthWeight(depth: number): number {
  return TREE_DEPTH_WEIGHT[
    Math.min(Math.max(Math.floor(depth), 0), TREE_DEPTH_WEIGHT.length - 1)
  ];
}

/** Semantic colour role per depth tier — resolved by each platform to its own theme token. */
export const TREE_DEPTH_COLOR_ROLE = ['textPrimary', 'textSecondary', 'textSecondary'] as const;

/** Colour role for a tree row at the given depth (clamped to the last tier). */
export function treeDepthColorRole(depth: number): 'textPrimary' | 'textSecondary' {
  return TREE_DEPTH_COLOR_ROLE[
    Math.min(Math.max(Math.floor(depth), 0), TREE_DEPTH_COLOR_ROLE.length - 1)
  ];
}

// ── Scales ───────────────────────────────────────────────────────────────────

// Line spacing is now INDEPENDENT of font size. It used to be welded to the
// size bucket (FONT_SIZES.lineHeightRatio), so a reader who wanted big text was
// forced into loose leading and vice versa. 'normal' reproduces the old mid
// value so nobody's current page reflows on upgrade.
export const LINE_SPACING: Record<LineSpacing, number> = {
  tight: 1.30,
  normal: 1.50,
  relaxed: 1.72,
  loose: 1.95,
};

// `pad` is the horizontal padding; `maxWidth` caps the measure on tablets and
// desktop. On a phone only `pad` binds, which is why the wide setting narrows
// the column by ADDING padding rather than by lowering maxWidth alone.
//
// ⚠️ `pad` houses BOTH gutters — paragraph numbers overhang into the inline-end
// side, annotation icons into the inline-start side — and both are PINNED a
// fixed distance from the page edge (NUMBER_EDGE / ICON_EDGE), not a fixed
// distance from the text. Changing the margin therefore moves only the text:
// the numbers and icons stay put at the edge and the white space between them
// and the text grows or shrinks. (Until 2026-10-18 the gutters were capped at
// 34/32px from the text, so at "wide" the numbers rode inward with the text
// and the steps were only 12–16px apart — the setting read as a nudge, not a
// margin. Owner's report.) `narrow` is 36 because an annotation icon is 25px
// wide: ICON_EDGE + 25 + a few px of air.
// Mirrors the mobile repo's src/config/readerTypography.ts — change both.
//
// `full` (2026-12-21) gives the gutters back to the text: 20px a side, no
// paragraph numbers. Annotation icons don't fit in 20px, so a book that has any
// is laid out at `narrow` instead — see effectiveMargins.
export const MARGINS: Record<Margins, { pad: number; maxWidth: number }> = {
  full:   { pad: 20, maxWidth: 860 },
  narrow: { pad: 36, maxWidth: 780 },
  normal: { pad: 52, maxWidth: 700 },
  wide:   { pad: 72, maxWidth: 620 },
};

/** Paragraph numbers end this far from the page edge, at every margin. */
export const NUMBER_EDGE = 8;
/** Annotation icons start this far from the page edge, at every margin. */
export const ICON_EDGE = 5;

/** Number gutter: distance from the text edge to where the number ends. */
export const gutterFor = (pad: number) => pad - NUMBER_EDGE;
/** Annotation-icon gutter: distance from the text edge to the icon's outer edge. */
export const iconGutterFor = (pad: number) => pad - ICON_EDGE;

/** The margins a book is actually laid out with. */
export const effectiveMargins = (margins: Margins, hasMarginIcons: boolean): Margins =>
  (margins === 'full' && hasMarginIcons ? 'narrow' : margins);

export const LETTER_SPACING_RANGE = { min: -0.02, max: 0.06, step: 0.01 };
export const WORD_SPACING_RANGE   = { min: 0,     max: 0.30, step: 0.05 };
export const WEIGHT_RANGE         = { min: 300,   max: 600,  step: 50   };

// ── Themes ───────────────────────────────────────────────────────────────────
// `bg`/`fg` are the page. `muted` is the paragraph-number gutter and
// attributions. `rule` is hairlines and chapter dividers. `accent` is the
// small-caps chapter label.
//
// 'night' deliberately does NOT pair pure white with pure black: at OLED
// contrast that combination halates and smears serif stems. It dims the text
// instead, which is what every good night mode does.

export interface ReaderPalette {
  bg: string; fg: string; muted: string; rule: string; accent: string;
  /** Chrome (status bar, native WebView backing layer) should match the page. */
  isDarkChrome: boolean;
}

export const READER_THEMES: Record<Exclude<ReaderThemeKey, 'system'>, ReaderPalette> = {
  light: { bg: '#FFFFFF', fg: '#1C2B35', muted: '#8A97A3', rule: '#E5E7EB', accent: '#1B6B7B', isDarkChrome: false },
  sepia: { bg: '#FAF3E4', fg: '#453425', muted: '#9C8B70', rule: '#E3D7BF', accent: '#8A6A3B', isDarkChrome: false },
  quiet: { bg: '#E9E7E1', fg: '#2F312C', muted: '#83857D', rule: '#D2D0C8', accent: '#5B6B58', isDarkChrome: false },
  dark:  { bg: '#0F1923', fg: '#E2EAF2', muted: '#5C7A8E', rule: '#2D4050', accent: '#2D9DB3', isDarkChrome: true },
  night: { bg: '#000000', fg: '#B9C4CF', muted: '#4A5A68', rule: '#1C2730', accent: '#2D9DB3', isDarkChrome: true },
};

/** Resolve 'system' against the app's current dark-mode state. */
export function resolveTheme(key: ReaderThemeKey, isDark: boolean): ReaderPalette {
  if (key === 'system') return isDark ? READER_THEMES.dark : READER_THEMES.light;
  return READER_THEMES[key];
}

// ── Payload ──────────────────────────────────────────────────────────────────
// What the WebView (mobile) or the passage container (web) actually receives.
// Everything is pre-resolved here so neither renderer has to know the scales.

export interface ReaderThemePayload {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  background: string;
  text: string;
  muted: string;
  rule: string;
  accent: string;
  padding: number;
  maxWidth: number;
  gutter: number;
  iconGutter: number;
  justify: boolean;
  indent: boolean;
  paragraphGap: number;      // em
  letterSpacing: number;     // em
  wordSpacing: number;       // em
  weight: number;
  showParagraphNumbers: boolean;
  /** Dark themes get antialiased smoothing; light ones must NOT — it
   *  under-weights serif stems on a light ground. */
  darkSmoothing: boolean;
  /** 1 = normal; 0 for a Perso-Arabic book — see
   *  scriptNeedsHeadingLetterSpacingDisabled for why letter-spacing on the
   *  reader's decorative headings breaks joining there, regardless of face. */
  headingLetterSpacingScale: number;
}

export function buildThemePayload(
  prefs: ReaderPrefs,
  fontSizePx: number,
  isDark: boolean,
  // Optional per-book script — composes the per-script (scriptScale) and
  // per-script-face (scriptFaceScale) apparent-size corrections on top of the
  // per-typeface x-height correction. Omitted / undefined / null → both return
  // 1, so 3-arg callers are unchanged.
  bookLanguage?: string | null,
  // This book has note / tag / X-Ref icons in its margin.
  hasMarginIcons = false,
): ReaderThemePayload {
  const palette = resolveTheme(prefs.theme, isDark);
  const face = TYPEFACES.find(t => t.key === prefs.typeface) ?? TYPEFACES[0];
  const margins = effectiveMargins(prefs.margins, hasMarginIcons);
  const m = MARGINS[margins];
  const pad = m.pad;

  return {
    fontFamily: face.stack,
    // Per-typeface x-height correction (sizeMultiplier), per-script
    // apparent-size correction (scriptScale) and per-script-face correction
    // (scriptFaceScale) compose multiplicatively.
    fontSize: Math.round(
      fontSizePx * (face.sizeMultiplier ?? 1)
        * scriptScale(bookLanguage) * scriptFaceScale(prefs, bookLanguage),
    ),
    lineHeight: LINE_SPACING[prefs.lineSpacing],
    background: palette.bg,
    text: palette.fg,
    muted: palette.muted,
    rule: palette.rule,
    accent: palette.accent,
    padding: pad,
    maxWidth: m.maxWidth,
    // At `full` there are no numbers; only the saved-place bookmark uses this
    // gutter, and it needs nearly all of it to stay off the text.
    gutter: margins === 'full' ? pad - 2 : gutterFor(pad),
    iconGutter: iconGutterFor(pad),
    justify: prefs.justify,
    indent: prefs.paragraphStyle === 'indented',
    // Indented paragraphs are the traditional book setting: first-line indent
    // AND no vertical gap. Keeping the gap as well gives you both cues at once,
    // which reads as a mistake.
    paragraphGap: prefs.paragraphStyle === 'indented' ? 0 : 1,
    letterSpacing: prefs.letterSpacing,
    wordSpacing: prefs.wordSpacing,
    weight: face.weightAxis ? prefs.weight : (prefs.weight >= 550 ? 700 : 400),
    showParagraphNumbers: prefs.showParagraphNumbers && prefs.margins !== 'full',
    darkSmoothing: palette.isDarkChrome,
    headingLetterSpacingScale: scriptNeedsHeadingLetterSpacingDisabled(bookLanguage) ? 0 : 1,
  };
}

/** Tolerant of partial/legacy/garbage stored values — never throws. */
export function normalizePrefs(raw: unknown): ReaderPrefs {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<ReaderPrefs>;
  const oneOf = <T extends string>(v: unknown, allowed: readonly T[], d: T): T =>
    (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : d);
  const clamp = (v: unknown, lo: number, hi: number, d: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;

  return {
    typeface: oneOf(p.typeface, TYPEFACES.map(t => t.key), DEFAULT_READER_PREFS.typeface),
    lineSpacing: oneOf(p.lineSpacing, ['tight', 'normal', 'relaxed', 'loose'] as const, DEFAULT_READER_PREFS.lineSpacing),
    margins: oneOf(p.margins, ['full', 'narrow', 'normal', 'wide'] as const, DEFAULT_READER_PREFS.margins),
    justify: typeof p.justify === 'boolean' ? p.justify : DEFAULT_READER_PREFS.justify,
    paragraphStyle: oneOf(p.paragraphStyle, ['spaced', 'indented'] as const, DEFAULT_READER_PREFS.paragraphStyle),
    letterSpacing: clamp(p.letterSpacing, LETTER_SPACING_RANGE.min, LETTER_SPACING_RANGE.max, 0),
    wordSpacing: clamp(p.wordSpacing, WORD_SPACING_RANGE.min, WORD_SPACING_RANGE.max, 0),
    weight: clamp(p.weight, WEIGHT_RANGE.min, WEIGHT_RANGE.max, 400),
    theme: oneOf(p.theme, ['light', 'sepia', 'quiet', 'dark', 'night', 'system'] as const, DEFAULT_READER_PREFS.theme),
    showParagraphNumbers: typeof p.showParagraphNumbers === 'boolean'
      ? p.showParagraphNumbers : DEFAULT_READER_PREFS.showParagraphNumbers,
    scriptFaceArabic: resolveScriptFaceKey('arabic', (p as any).scriptFaceArabic),
    scriptFaceCjk: resolveScriptFaceKey('cjk', (p as any).scriptFaceCjk),
    // Falls back to the OLD shared scriptFaceArabic value when scriptFacePersian
    // has never been written (every account from before this field existed) —
    // Amiri/Scheherazade New resolve identically either way, so a Persian
    // reader's prior choice carries over instead of silently reverting to the
    // list default.
    scriptFacePersian: resolveScriptFaceKey(
      'persian', (p as any).scriptFacePersian ?? (p as any).scriptFaceArabic,
    ),
  };
}
