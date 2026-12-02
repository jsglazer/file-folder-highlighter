import { describe, it, expect } from 'vitest';
import {
	DEFAULT_SETTINGS,
	migrateSettings,
	removeById,
	removePathsOnDelete,
	rewritePathsOnRename,
	stripExtension,
} from '../src/settings';

describe('DEFAULT_SETTINGS', () => {
	it('starts with empty rule collections', () => {
		expect(DEFAULT_SETTINGS.colorCombos).toEqual([]);
		expect(DEFAULT_SETTINGS.fileColors).toEqual([]);
		expect(DEFAULT_SETTINGS.regexRules).toEqual([]);
		expect(DEFAULT_SETTINGS.yamlRules).toEqual([]);
		expect(DEFAULT_SETTINGS.conditionalRules).toEqual([]);
		expect(DEFAULT_SETTINGS.folderHighlightRules).toEqual([]);
	});

	it('defaults the folder hierarchy highlight to off', () => {
		expect(DEFAULT_SETTINGS.hierarchyEnabled).toBe(false);
		expect(DEFAULT_SETTINGS.hierarchyFontColorLight).toBe('#ffffff');
		expect(DEFAULT_SETTINGS.hierarchyBgColorLight).toBe('#2c7be5');
		expect(DEFAULT_SETTINGS.hierarchyFontColorDark).toBe('#ffffff');
		expect(DEFAULT_SETTINGS.hierarchyBgColorDark).toBe('#2c7be5');
		expect(DEFAULT_SETTINGS.hierarchyShadeTree).toBe(false);
	});

	it('defaults active file highlighting to off', () => {
		expect(DEFAULT_SETTINGS.activeFileHighlightEnabled).toBe(false);
		expect(DEFAULT_SETTINGS.activeFileFontColorLight).toBe('#ffffff');
		expect(DEFAULT_SETTINGS.activeFileBgColorLight).toBe('#e67e22');
		expect(DEFAULT_SETTINGS.activeFileFontColorDark).toBe('#ffffff');
		expect(DEFAULT_SETTINGS.activeFileBgColorDark).toBe('#e67e22');
	});
});

describe('migrateSettings', () => {
	it('returns defaults when given no prior data', () => {
		expect(migrateSettings(undefined)).toEqual(DEFAULT_SETTINGS);
		expect(migrateSettings(null)).toEqual(DEFAULT_SETTINGS);
	});

	it('lifts legacy single fontColor/bgColor onto both theme variants for every rule list', () => {
		const legacy = {
			colorCombos: [{ id: 'a', name: 'Key', fontColor: '#050000', bgColor: '#7af5bc' }],
			regexRules: [
				{
					id: 'b',
					name: 'Dev Docs',
					pattern: '\\bDev$',
					fontColor: '#0033ff',
					bgColor: '',
					appliesTo: 'files',
					applyToTab: true,
				},
			],
			conditionalRules: [
				{
					id: 'c',
					name: 'Latest Update',
					folderPattern: '^Updates$',
					filePattern: 'Update(\\d+)',
					condition: 'max',
					bgColor: '',
					fontColor: '#15c412',
					applyToTab: true,
				},
			],
			yamlRules: [],
			folderHighlightRules: [
				{
					id: 'd',
					path: 'Projects/Work',
					fontColor: '#ff00ff',
					bgColor: '',
				},
			],
		};

		const migrated = migrateSettings(legacy);

		expect(migrated.colorCombos[0]).toMatchObject({
			fontColorLight: '#050000',
			fontColorDark: '#050000',
			bgColorLight: '#7af5bc',
			bgColorDark: '#7af5bc',
		});
		expect(migrated.regexRules[0]).toMatchObject({
			fontColorLight: '#0033ff',
			fontColorDark: '#0033ff',
			bgColorLight: '',
			bgColorDark: '',
		});
		expect(migrated.conditionalRules[0]).toMatchObject({
			fontColorLight: '#15c412',
			fontColorDark: '#15c412',
		});
		expect(migrated.folderHighlightRules[0]).toMatchObject({
			fontColorLight: '#ff00ff',
			fontColorDark: '#ff00ff',
			bgColorLight: '',
			bgColorDark: '',
		});

		// Legacy keys are removed once migrated.
		expect(migrated.colorCombos[0]).not.toHaveProperty('fontColor');
		expect(migrated.colorCombos[0]).not.toHaveProperty('bgColor');
	});

	it('lifts legacy hierarchyFontColor/hierarchyBgColor onto both theme variants', () => {
		const migrated = migrateSettings({
			hierarchyEnabled: true,
			hierarchyFontColor: '',
			hierarchyBgColor: '#d6e5d9',
		});

		expect(migrated.hierarchyFontColorLight).toBe('');
		expect(migrated.hierarchyFontColorDark).toBe('');
		expect(migrated.hierarchyBgColorLight).toBe('#d6e5d9');
		expect(migrated.hierarchyBgColorDark).toBe('#d6e5d9');
	});

	it('leaves already-migrated Light/Dark fields untouched', () => {
		const migrated = migrateSettings({
			colorCombos: [
				{
					id: 'a',
					name: 'Key',
					fontColorLight: '#111111',
					fontColorDark: '#222222',
					bgColorLight: '#333333',
					bgColorDark: '#444444',
				},
			],
		});

		expect(migrated.colorCombos[0]).toMatchObject({
			fontColorLight: '#111111',
			fontColorDark: '#222222',
			bgColorLight: '#333333',
			bgColorDark: '#444444',
		});
	});
});

describe('stripExtension', () => {
	it('drops the extension but keeps the directories', () => {
		expect(stripExtension('Classes/2026/Bio/Bio Notes.md')).toBe('Classes/2026/Bio/Bio Notes');
	});

	it('leaves extensionless paths alone', () => {
		expect(stripExtension('Classes/2026/Bio')).toBe('Classes/2026/Bio');
	});

	it('ignores dots in parent folder names', () => {
		expect(stripExtension('v1.2/notes')).toBe('v1.2/notes');
	});

	it('keeps a leading-dot filename intact', () => {
		expect(stripExtension('Classes/.hidden')).toBe('Classes/.hidden');
	});
});

describe('migrateSettings hardening', () => {
	it('coerces non-array list keys from a corrupt data.json to empty arrays', () => {
		const migrated = migrateSettings({
			colorCombos: {},
			fileColors: 'oops',
			regexRules: null,
			yamlRules: 5,
			conditionalRules: { a: 1 },
			folderHighlightRules: true,
		});
		for (const key of [
			'colorCombos',
			'fileColors',
			'regexRules',
			'yamlRules',
			'conditionalRules',
			'folderHighlightRules',
		] as const) {
			expect(migrated[key]).toEqual([]);
		}
	});

	it('drops non-object entries inside list keys', () => {
		const migrated = migrateSettings({ fileColors: [null, 3, { path: 'a', comboId: 'x' }] });
		expect(migrated.fileColors).toEqual([{ path: 'a', comboId: 'x' }]);
	});

	it('treats a non-object root (e.g. an array or string) as no data', () => {
		expect(migrateSettings([1, 2])).toEqual(DEFAULT_SETTINGS);
		expect(migrateSettings('x')).toEqual(DEFAULT_SETTINGS);
	});

	it('never hands back the DEFAULT_SETTINGS array instances', () => {
		const a = migrateSettings(undefined);
		a.fileColors.push({ path: 'p', comboId: 'c' });
		a.colorCombos.push({
			id: 'c',
			name: '',
			fontColorLight: '',
			bgColorLight: '',
			fontColorDark: '',
			bgColorDark: '',
		});
		expect(DEFAULT_SETTINGS.fileColors).toEqual([]);
		expect(DEFAULT_SETTINGS.colorCombos).toEqual([]);
		expect(migrateSettings(undefined).fileColors).toEqual([]);
	});
});

describe('rewritePathsOnRename', () => {
	it('rewrites the exact path and every descendant, leaving siblings alone', () => {
		const entries = [{ path: 'A' }, { path: 'A/x.md' }, { path: 'A/B/y.md' }, { path: 'AB/z.md' }];
		expect(rewritePathsOnRename(entries, 'A', 'Q/A2')).toBe(true);
		expect(entries.map((e) => e.path)).toEqual(['Q/A2', 'Q/A2/x.md', 'Q/A2/B/y.md', 'AB/z.md']);
	});

	it('reports no change when nothing matched', () => {
		const entries = [{ path: 'B' }];
		expect(rewritePathsOnRename(entries, 'A', 'C')).toBe(false);
		expect(entries[0].path).toBe('B');
	});

	it('applies to folder-highlight rules too (regression: renames orphaned folder rules)', () => {
		const rules = [
			{
				id: 'f',
				path: 'Projects/Work',
				fontColorLight: '',
				bgColorLight: '',
				fontColorDark: '',
				bgColorDark: '',
			},
		];
		rewritePathsOnRename(rules, 'Projects', 'Archive/Projects');
		expect(rules[0].path).toBe('Archive/Projects/Work');
		expect(rules[0].id).toBe('f');
	});
});

describe('removePathsOnDelete', () => {
	it('drops the path and its descendants but not prefix-sharing siblings', () => {
		const out = removePathsOnDelete([{ path: 'A' }, { path: 'A/x' }, { path: 'AB' }], 'A');
		expect(out.map((e) => e.path)).toEqual(['AB']);
	});
});

describe('removeById', () => {
	it('removes by id so a second (double-click) call is a no-op, not a neighbour delete', () => {
		const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
		expect(removeById(list, 'b')).toBe(true);
		expect(removeById(list, 'b')).toBe(false);
		expect(list.map((e) => e.id)).toEqual(['a', 'c']);
	});
});
