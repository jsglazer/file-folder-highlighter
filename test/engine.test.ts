import { describe, it, expect } from 'vitest';
import {
	EngineFile,
	EngineFolder,
	RegexBudget,
	ancestorsOf,
	applyDynamicTiers,
	buildDescendantIndex,
	collectRegexMatches,
	computeStaticStyles,
	evaluateRules,
	frontmatterMatches,
	hasNestedQuantifier,
	pickColors,
} from '../src/engine';
import {
	ConditionalRule,
	DEFAULT_SETTINGS,
	FileFolderHighlighterSettings,
	RegexRule,
	YamlRule,
	migrateSettings,
} from '../src/settings';

const RED = {
	fontColorLight: '',
	bgColorLight: '#ff0000',
	fontColorDark: '',
	bgColorDark: '#ff0000',
};
const GREEN = {
	fontColorLight: '',
	bgColorLight: '#00ff00',
	fontColorDark: '',
	bgColorDark: '#00ff00',
};
const BLUE = {
	fontColorLight: '',
	bgColorLight: '#0000ff',
	fontColorDark: '',
	bgColorDark: '#0000ff',
};
const red = { font: '', bg: '#ff0000' };
const green = { font: '', bg: '#00ff00' };
const blue = { font: '', bg: '#0000ff' };

function file(path: string): EngineFile {
	const slash = path.lastIndexOf('/');
	const name = path.slice(slash + 1);
	return {
		path,
		basename: name.replace(/\.[^.]+$/, ''),
		parent: slash < 0 ? '/' : path.slice(0, slash),
	};
}
function folder(path: string): EngineFolder {
	return { path, name: path.slice(path.lastIndexOf('/') + 1) };
}

const FOLDERS = ['A', 'A/B', 'A/B/C', 'Updates', 'Other/Updates', 'Other'].map(folder);
const FILES = [
	'root.md',
	'A/a.md',
	'A/B/b.md',
	'A/B/C/c.md',
	'Updates/Update1.md',
	'Updates/Update10.md',
	'Updates/Update9.md',
	'Updates/notes.md',
	'Other/Updates/Update3.md',
	'Other/Updates/Update2.md',
].map(file);

function settings(
	over: Partial<FileFolderHighlighterSettings> = {},
): FileFolderHighlighterSettings {
	return { ...migrateSettings({}), ...over };
}

function regexRule(over: Partial<RegexRule>): RegexRule {
	return { id: 'r', name: 'r', pattern: '', appliesTo: 'both', ...RED, ...over };
}

function run(s: FileFolderHighlighterSettings, activePath = '', fm: Record<string, unknown> = {}) {
	return evaluateRules({
		settings: s,
		files: FILES,
		folders: FOLDERS,
		getFrontmatter: (p) => fm[p],
		dark: false,
		activePath,
	}).maps;
}

describe('pickColors', () => {
	it('picks the theme variant and drops non-hex values', () => {
		const t = {
			fontColorLight: '#111',
			bgColorLight: 'red;x',
			fontColorDark: '#222',
			bgColorDark: '#333',
		};
		expect(pickColors(t, false)).toEqual({ font: '#111', bg: '' });
		expect(pickColors(t, true)).toEqual({ font: '#222', bg: '#333' });
	});
});

describe('regex rules (tier 1)', () => {
	it('matches by name by default and by extension-stripped path when asked', () => {
		const byName = run(
			settings({ regexRules: [regexRule({ pattern: '^b$', appliesTo: 'files' })] }),
		);
		expect(byName.navFile.get('A/B/b.md')).toEqual(red);
		const byPath = run(
			settings({
				regexRules: [regexRule({ pattern: '^A/B/b$', matchTarget: 'path', appliesTo: 'files' })],
			}),
		);
		expect(byPath.navFile.get('A/B/b.md')).toEqual(red);
		expect(byPath.navFile.size).toBe(1);
	});

	it('honours appliesTo, applyToNav and applyToTab', () => {
		const folderOnly = run(
			settings({ regexRules: [regexRule({ pattern: '^B$', appliesTo: 'folders' })] }),
		);
		expect(folderOnly.navFolder.get('A/B')).toEqual(red);
		expect(folderOnly.navFile.size).toBe(0);

		const tabOnly = run(
			settings({
				regexRules: [regexRule({ pattern: '^a$', applyToNav: false, applyToTab: true })],
			}),
		);
		expect(tabOnly.navFile.size).toBe(0);
		expect(tabOnly.tab.get('A/a.md')).toEqual(red);
	});

	it('shadeTree shades every descendant of a matched folder (and tabs when enabled)', () => {
		const m = run(
			settings({
				regexRules: [
					regexRule({ pattern: '^B$', appliesTo: 'folders', shadeTree: true, applyToTab: true }),
				],
			}),
		);
		expect(m.navFolder.get('A/B/C')).toEqual(red);
		expect(m.navFile.get('A/B/b.md')).toEqual(red);
		expect(m.navFile.get('A/B/C/c.md')).toEqual(red);
		expect(m.tab.get('A/B/C/c.md')).toEqual(red);
		expect(m.navFile.has('A/a.md')).toBe(false);
	});

	it('skips empty, invalid and colorless rules', () => {
		const m = run(
			settings({
				regexRules: [
					regexRule({ pattern: '' }),
					regexRule({ pattern: '(' }),
					regexRule({ pattern: '.', bgColorLight: '', fontColorLight: '' }),
				],
			}),
		);
		expect(m.navFile.size + m.navFolder.size).toBe(0);
	});
});

describe('YAML rules (tier 2)', () => {
	const rule: YamlRule = { id: 'y', name: 'y', key: 'Status', value: ' Refine ', ...GREEN };

	it('matches scalars, numbers/booleans and list members after trimming', () => {
		expect(frontmatterMatches({ Status: 'Refine ' }, 'Status', 'Refine')).toBe(true);
		expect(frontmatterMatches({ Status: ['x', ' Refine'] }, 'Status', 'Refine')).toBe(true);
		expect(frontmatterMatches({ n: 3 }, 'n', '3')).toBe(true);
		expect(frontmatterMatches({ b: true }, 'b', 'true')).toBe(true);
		expect(frontmatterMatches({ Status: { a: 1 } }, 'Status', 'Refine')).toBe(false);
		expect(frontmatterMatches(undefined, 'Status', 'Refine')).toBe(false);
		expect(frontmatterMatches({ Status: null }, 'Status', 'Refine')).toBe(false);
	});

	it('styles matching files only', () => {
		const m = run(settings({ yamlRules: [rule] }), '', {
			'A/a.md': { Status: 'Refine' },
			'A/B/b.md': { Status: 'Done' },
		});
		expect(m.navFile.get('A/a.md')).toEqual(green);
		expect(m.navFile.has('A/B/b.md')).toBe(false);
		expect(m.navFolder.size).toBe(0);
	});
});

describe('conditional rules (tier 3)', () => {
	const cond = (condition: 'max' | 'min'): ConditionalRule => ({
		id: 'c',
		name: 'c',
		folderPattern: '^Updates$',
		filePattern: 'Update(\\d+)',
		condition,
		applyToTab: true,
		...BLUE,
	});

	it('max picks the numerically largest direct child in every matching folder', () => {
		const m = run(settings({ conditionalRules: [cond('max')] }));
		expect(m.navFile.get('Updates/Update10.md')).toEqual(blue); // numeric, not lexicographic
		expect(m.navFile.get('Other/Updates/Update3.md')).toEqual(blue);
		expect(m.tab.get('Updates/Update10.md')).toEqual(blue);
		expect(m.navFile.size).toBe(2);
	});

	it('min picks the smallest', () => {
		const m = run(settings({ conditionalRules: [cond('min')] }));
		expect(m.navFile.get('Updates/Update1.md')).toEqual(blue);
		expect(m.navFile.get('Other/Updates/Update2.md')).toEqual(blue);
	});
});

describe('priority tiers', () => {
	const combo = { id: 'k', name: 'k', ...GREEN, applyToTab: true };

	it('later static tiers override earlier ones: regex < yaml < conditional < explicit', () => {
		const s = settings({
			regexRules: [regexRule({ pattern: 'Update', appliesTo: 'files' })],
			conditionalRules: [
				{
					id: 'c',
					name: 'c',
					folderPattern: '^Updates$',
					filePattern: 'Update(\\d+)',
					condition: 'max',
					...BLUE,
				},
			],
			colorCombos: [combo],
			fileColors: [{ path: 'Updates/Update9.md', comboId: 'k' }],
		});
		const m = run(s);
		expect(m.navFile.get('Updates/Update1.md')).toEqual(red); // regex only
		expect(m.navFile.get('Updates/Update10.md')).toEqual(blue); // conditional beats regex
		expect(m.navFile.get('Updates/Update9.md')).toEqual(green); // explicit beats regex
		expect(m.tab.get('Updates/Update9.md')).toEqual(green);
	});

	it('folder rules and explicit folder colors share a tier; explicit (later) wins', () => {
		const m = run(
			settings({
				folderHighlightRules: [{ id: 'f', path: 'A', ...RED }],
				colorCombos: [combo],
				fileColors: [{ path: 'A', comboId: 'k' }],
			}),
		);
		expect(m.navFolder.get('A')).toEqual(green);
	});

	it('active-file highlight overrides explicit colors; hierarchy styles ancestors only', () => {
		const s = settings({
			colorCombos: [combo],
			fileColors: [
				{ path: 'A/B/b.md', comboId: 'k' },
				{ path: 'A', comboId: 'k' },
			],
			activeFileHighlightEnabled: true,
			activeFileFontColorLight: '',
			activeFileBgColorLight: '#ff0000',
			hierarchyEnabled: true,
			hierarchyFontColorLight: '',
			hierarchyBgColorLight: '#0000ff',
		});
		const m = run(s, 'A/B/b.md');
		expect(m.navFile.get('A/B/b.md')).toEqual(red); // active file wins over hierarchy and explicit
		expect(m.navFolder.get('A')).toEqual(blue); // hierarchy beats explicit folder color
		expect(m.navFolder.get('A/B')).toEqual(blue);
		expect(m.navFolder.has('A/B/C')).toBe(false); // no shadeTree
	});

	it('hierarchy styles the active file itself when active-file highlighting is off', () => {
		const m = run(
			settings({
				hierarchyEnabled: true,
				hierarchyFontColorLight: '',
				hierarchyBgColorLight: '#0000ff',
			}),
			'A/B/b.md',
		);
		expect(m.navFile.get('A/B/b.md')).toEqual(blue);
	});

	it('hierarchy shadeTree shades every descendant of each ancestor but not the styled active file', () => {
		const m = run(
			settings({
				hierarchyEnabled: true,
				hierarchyShadeTree: true,
				hierarchyFontColorLight: '',
				hierarchyBgColorLight: '#0000ff',
				activeFileHighlightEnabled: true,
				activeFileFontColorLight: '',
				activeFileBgColorLight: '#ff0000',
			}),
			'A/B/b.md',
		);
		expect(m.navFolder.get('A/B/C')).toEqual(blue);
		expect(m.navFile.get('A/a.md')).toEqual(blue);
		expect(m.navFile.get('A/B/C/c.md')).toEqual(blue);
		expect(m.navFile.get('A/B/b.md')).toEqual(red);
		expect(m.navFile.has('Updates/Update1.md')).toBe(false);
	});
});

describe('static cache + dynamic tiers', () => {
	it('applyDynamicTiers leaves the cached static maps untouched', () => {
		const s = settings({
			hierarchyEnabled: true,
			hierarchyFontColorLight: '',
			hierarchyBgColorLight: '#0000ff',
		});
		const res = computeStaticStyles({
			settings: s,
			files: FILES,
			folders: FOLDERS,
			getFrontmatter: () => undefined,
			dark: false,
		});
		const first = applyDynamicTiers(res.maps, s, 'A/a.md', false, res.index);
		expect(first.navFolder.get('A')).toEqual(blue);
		expect(res.maps.navFolder.size).toBe(0);
		const second = applyDynamicTiers(res.maps, s, 'Updates/notes.md', false, res.index);
		expect(second.navFolder.has('A')).toBe(false);
		expect(second.navFolder.get('Updates')).toEqual(blue);
	});
});

describe('descendant index', () => {
	it('maps each folder to every nested folder and file', () => {
		expect(ancestorsOf('A/B/c.md')).toEqual(['A', 'A/B']);
		const idx = buildDescendantIndex(FILES, FOLDERS);
		expect(idx.folders.get('A')).toEqual(['A/B', 'A/B/C']);
		expect(idx.files.get('A/B')?.sort()).toEqual(['A/B/C/c.md', 'A/B/b.md']);
		expect(idx.files.has('root.md')).toBe(false);
	});
});

describe('shared regex matcher', () => {
	it('returns files and folders the same way the settings preview lists them', () => {
		const m = collectRegexMatches(
			{ appliesTo: 'both', matchTarget: 'name' },
			/^B$|^b$/,
			FILES,
			FOLDERS,
		);
		expect(m.files.map((f) => f.path)).toEqual(['A/B/b.md']);
		expect(m.folders.map((f) => f.path)).toEqual(['A/B']);
		expect(m.aborted).toBe(false);
	});
});

describe('regex time budget', () => {
	it('abandons a rule once its budget is spent and reports it', () => {
		let t = 0;
		const now = () => (t += 100); // every check costs 100 ms
		const res = computeStaticStyles({
			settings: settings({ regexRules: [regexRule({ id: 'slow', pattern: '.' })] }),
			files: FILES,
			folders: FOLDERS,
			getFrontmatter: () => undefined,
			dark: false,
			now,
			regexBudgetMs: 250,
		});
		expect(res.slowRules).toEqual(['slow']);
		expect(res.maps.navFile.size).toBe(0);
	});

	it('RegexBudget latches once exceeded', () => {
		let t = 0;
		const b = new RegexBudget(() => t, 10);
		expect(b.exceeded()).toBe(false);
		t = 11;
		expect(b.exceeded()).toBe(true);
		t = 0;
		expect(b.exceeded()).toBe(true);
	});

	it('flags nested quantifiers but not ordinary patterns', () => {
		expect(hasNestedQuantifier('(a+)+')).toBe(true);
		expect(hasNestedQuantifier('(\\w*)*$')).toBe(true);
		expect(hasNestedQuantifier('((ab)+)+')).toBe(true);
		expect(hasNestedQuantifier('(x+){2,}')).toBe(true);
		expect(hasNestedQuantifier('Update(\\d+)')).toBe(false);
		expect(hasNestedQuantifier('^(foo|bar)+$')).toBe(false);
		expect(hasNestedQuantifier('[(a+)]+')).toBe(false);
		expect(hasNestedQuantifier('\\(a+\\)+')).toBe(false);
	});
});

describe('defaults are not shared', () => {
	it('evaluating with migrated settings never mutates DEFAULT_SETTINGS', () => {
		const s = settings();
		s.regexRules.push(regexRule({ pattern: 'x' }));
		expect(DEFAULT_SETTINGS.regexRules).toEqual([]);
	});
});
