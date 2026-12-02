// Pure rule-evaluation engine. Nothing in this module touches Obsidian's App,
// vault, metadata cache or DOM: callers pass plain path lists, a frontmatter
// lookup and the current theme, and get back the three path → style maps.
// That keeps the priority semantics the README promises unit-testable.
import { FileFolderHighlighterSettings, RegexRule, ThemedColors, stripExtension } from './settings';

// Colors are applied to element styles; only accept hex values (which is all
// the color pickers can produce) so a hand-edited data.json can't inject
// arbitrary CSS values.
export const SAFE_COLOR = /^#[0-9a-fA-F]{3,8}$/;

export type NavStyle = { font: string; bg: string };

export interface EngineFile {
	/** Full vault path, e.g. "A/B/Note.md". */
	path: string;
	/** File name without extension, e.g. "Note". */
	basename: string;
	/** Path of the containing folder ("" or "/" for the vault root). */
	parent: string;
}

export interface EngineFolder {
	path: string;
	name: string;
}

export interface StyleMaps {
	navFile: Map<string, NavStyle>;
	navFolder: Map<string, NavStyle>;
	tab: Map<string, NavStyle>;
}

/** Folder path → every folder / file path nested anywhere beneath it. */
export interface DescendantIndex {
	folders: Map<string, string[]>;
	files: Map<string, string[]>;
}

export interface StaticInputs {
	settings: FileFolderHighlighterSettings;
	files: EngineFile[];
	folders: EngineFolder[];
	getFrontmatter: (path: string) => unknown;
	dark: boolean;
	/** Reused if supplied; built from files/folders otherwise. */
	index?: DescendantIndex;
	/** Clock for the regex time budget (ms). Defaults to performance.now. */
	now?: () => number;
	/** Per-rule regex time budget in ms; a rule that exceeds it is abandoned. */
	regexBudgetMs?: number;
}

export interface StaticResult {
	maps: StyleMaps;
	index: DescendantIndex;
	/** Ids of rules abandoned because their patterns exceeded the time budget. */
	slowRules: string[];
}

export const DEFAULT_REGEX_BUDGET_MS = 500;

/** Resolves a rule's Light/Dark pair down to the (validated) colors for the theme. */
export function pickColors(t: ThemedColors, dark: boolean): NavStyle {
	const safe = (c: string) => (typeof c === 'string' && SAFE_COLOR.test(c) ? c : '');
	return {
		font: safe(dark ? t.fontColorDark : t.fontColorLight),
		bg: safe(dark ? t.bgColorDark : t.bgColorLight),
	};
}

/** Compiles a user pattern, returning null for an empty or invalid one. */
export function compileRegex(pattern: string): RegExp | null {
	if (!pattern) return null;
	try {
		return new RegExp(pattern);
	} catch {
		return null;
	}
}

/**
 * Heuristic warning for patterns prone to catastrophic backtracking: a
 * quantified group whose body itself contains a quantifier, e.g. (a+)+,
 * (\w*)*, (x+){2,}. Not exhaustive — the time budget is the real guard.
 */
export function hasNestedQuantifier(pattern: string): boolean {
	// Strip escapes and character classes so their contents can't look like
	// quantifiers or parentheses.
	const s = pattern.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, 'x');
	const stack: boolean[] = [];
	for (let i = 0; i < s.length; i++) {
		const ch = s[i];
		if (ch === '(') {
			stack.push(false);
		} else if (ch === ')') {
			const innerQuantified = stack.pop() ?? false;
			const next = s[i + 1];
			const quantifiedGroup = next === '*' || next === '+' || next === '{';
			if (innerQuantified && quantifiedGroup) return true;
			// A group containing a quantifier makes its parent "quantified" too.
			if (stack.length && (innerQuantified || quantifiedGroup)) stack[stack.length - 1] = true;
		} else if ((ch === '*' || ch === '+' || ch === '{') && stack.length) {
			stack[stack.length - 1] = true;
		}
	}
	return false;
}

/** Tracks elapsed time for one rule; exceeded() latches once the budget is spent. */
export class RegexBudget {
	private readonly start: number;
	private blown = false;
	constructor(
		private readonly now: () => number,
		private readonly limitMs: number,
	) {
		this.start = now();
	}
	exceeded(): boolean {
		if (!this.blown && this.now() - this.start > this.limitMs) this.blown = true;
		return this.blown;
	}
}

export interface RegexMatches {
	files: EngineFile[];
	folders: EngineFolder[];
	/** True if the budget ran out before every candidate was tested. */
	aborted: boolean;
}

/**
 * The single regex matcher shared by rule evaluation and the settings
 * preview: honours appliesTo and matchTarget (name vs extension-stripped path).
 */
export function collectRegexMatches(
	rule: Pick<RegexRule, 'appliesTo' | 'matchTarget'>,
	regex: RegExp,
	files: EngineFile[],
	folders: EngineFolder[],
	budget?: RegexBudget,
): RegexMatches {
	const out: RegexMatches = { files: [], folders: [], aborted: false };
	const byPath = rule.matchTarget === 'path';
	if (rule.appliesTo !== 'folders') {
		for (const file of files) {
			if (budget?.exceeded()) return { ...out, aborted: true };
			if (regex.test(byPath ? stripExtension(file.path) : file.basename)) out.files.push(file);
		}
	}
	if (rule.appliesTo !== 'files') {
		for (const folder of folders) {
			if (budget?.exceeded()) return { ...out, aborted: true };
			if (regex.test(byPath ? folder.path : folder.name)) out.folders.push(folder);
		}
	}
	return out;
}

/** Every proper ancestor folder path of a vault path: "A/B/c.md" → ["A", "A/B"]. */
export function ancestorsOf(path: string): string[] {
	const parts = path.split('/');
	const out: string[] = [];
	for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
	return out;
}

/** Builds folder → descendants once per update (O(items × depth)), replacing per-folder scans. */
export function buildDescendantIndex(
	files: EngineFile[],
	folders: EngineFolder[],
): DescendantIndex {
	const idx: DescendantIndex = { folders: new Map(), files: new Map() };
	const add = (m: Map<string, string[]>, key: string, val: string) => {
		const arr = m.get(key);
		if (arr) arr.push(val);
		else m.set(key, [val]);
	};
	for (const f of folders) for (const a of ancestorsOf(f.path)) add(idx.folders, a, f.path);
	for (const f of files) for (const a of ancestorsOf(f.path)) add(idx.files, a, f.path);
	return idx;
}

function toComparable(v: unknown): string {
	if (typeof v === 'string') return v.trim();
	if (typeof v === 'number' || typeof v === 'boolean') return String(v).trim();
	return '';
}

/** True if frontmatter[key] equals value (scalar) or contains it (list), after trimming. */
export function frontmatterMatches(fm: unknown, key: string, value: string): boolean {
	if (!fm || typeof fm !== 'object') return false;
	const val: unknown = (fm as Record<string, unknown>)[key];
	if (val === undefined || val === null) return false;
	const target = value.trim();
	return Array.isArray(val)
		? val.some((v) => toComparable(v) === target)
		: toComparable(val) === target;
}

/**
 * Tiers 1–4, which depend only on rules and vault contents (not on the active
 * file): regex → YAML → conditional → folder rules + explicit assignments.
 * Later tiers overwrite earlier ones.
 */
export function computeStaticStyles(input: StaticInputs): StaticResult {
	const { settings, files, folders, dark } = input;
	const now = input.now ?? (() => performance.now());
	const budgetMs = input.regexBudgetMs ?? DEFAULT_REGEX_BUDGET_MS;
	const index = input.index ?? buildDescendantIndex(files, folders);
	const navFile = new Map<string, NavStyle>();
	const navFolder = new Map<string, NavStyle>();
	const tab = new Map<string, NavStyle>();
	const slowRules: string[] = [];

	// 1. Regex rules — lowest priority
	for (const rule of settings.regexRules) {
		const regex = compileRegex(rule.pattern);
		if (!regex) continue;
		const style = pickColors(rule, dark);
		if (!style.font && !style.bg) continue;

		const budget = new RegexBudget(now, budgetMs);
		const m = collectRegexMatches(rule, regex, files, folders, budget);
		if (m.aborted) {
			slowRules.push(rule.id);
			continue;
		}
		for (const file of m.files) {
			if (rule.applyToNav !== false) navFile.set(file.path, style);
			if (rule.applyToTab) tab.set(file.path, style);
		}
		if (rule.applyToNav === false) continue;
		for (const folder of m.folders) {
			navFolder.set(folder.path, style);
			if (!rule.shadeTree) continue;
			for (const p of index.folders.get(folder.path) ?? []) navFolder.set(p, style);
			for (const p of index.files.get(folder.path) ?? []) {
				navFile.set(p, style);
				if (rule.applyToTab) tab.set(p, style);
			}
		}
	}

	// 2. YAML frontmatter rules — files only
	for (const rule of settings.yamlRules) {
		if (!rule.key || !rule.value) continue;
		const style = pickColors(rule, dark);
		if (!style.font && !style.bg) continue;
		for (const file of files) {
			if (frontmatterMatches(input.getFrontmatter(file.path), rule.key, rule.value)) {
				navFile.set(file.path, style);
			}
		}
	}

	// 3. Conditional rules — select max/min file among each matching folder's
	// direct children.
	const childrenOf = new Map<string, EngineFile[]>();
	if (settings.conditionalRules.length) {
		for (const f of files) {
			const arr = childrenOf.get(f.parent);
			if (arr) arr.push(f);
			else childrenOf.set(f.parent, [f]);
		}
	}
	for (const rule of settings.conditionalRules) {
		const folderRe = compileRegex(rule.folderPattern);
		const fileRe = compileRegex(rule.filePattern);
		if (!folderRe || !fileRe) continue;
		const style = pickColors(rule, dark);
		if (!style.font && !style.bg) continue;

		const budget = new RegexBudget(now, budgetMs);
		const winners: string[] = [];
		let aborted = false;
		for (const folder of folders) {
			if (budget.exceeded()) {
				aborted = true;
				break;
			}
			if (!folderRe.test(folder.name)) continue;
			let best: { path: string; value: number } | null = null;
			for (const child of childrenOf.get(folder.path) ?? []) {
				const m = fileRe.exec(child.basename);
				if (m?.[1] === undefined) continue;
				const value = parseFloat(m[1]);
				if (isNaN(value)) continue;
				const better =
					best === null || (rule.condition === 'max' ? value > best.value : value < best.value);
				if (better) best = { path: child.path, value };
			}
			if (best) winners.push(best.path);
		}
		if (aborted) {
			slowRules.push(rule.id);
			continue;
		}
		for (const p of winners) {
			navFile.set(p, style);
			if (rule.applyToTab) tab.set(p, style);
		}
	}

	// 4. Folder highlighting rules + explicit file/folder assignments — same tier
	for (const rule of settings.folderHighlightRules) {
		if (!rule.path) continue;
		const style = pickColors(rule, dark);
		if (!style.font && !style.bg) continue;
		navFolder.set(rule.path, style);
	}

	for (const entry of settings.fileColors) {
		const combo = settings.colorCombos.find((c) => c.id === entry.comboId);
		if (!combo) continue;
		const style = pickColors(combo, dark);
		if (!style.font && !style.bg) continue;
		// A path is either a file or a folder; set both, only the matching
		// element will exist in the explorer DOM.
		navFile.set(entry.path, style);
		navFolder.set(entry.path, style);
		if (combo.applyToTab) tab.set(entry.path, style);
	}

	return { maps: { navFile, navFolder, tab }, index, slowRules };
}

/**
 * Tiers 5–6, which depend on the active file: layered over a copy of the
 * static maps so a leaf change never has to re-run tiers 1–4.
 */
export function applyDynamicTiers(
	base: StyleMaps,
	settings: FileFolderHighlighterSettings,
	activePath: string,
	dark: boolean,
	index: DescendantIndex,
): StyleMaps {
	const navFile = new Map(base.navFile);
	const navFolder = new Map(base.navFolder);
	const tab = new Map(base.tab);

	// 5. Active file highlighting — overrides every rule above for the active
	// file itself, independent of the ancestor-folder hierarchy below.
	let activeFileStyled = false;
	if (settings.activeFileHighlightEnabled && activePath) {
		const style = pickColors(
			{
				fontColorLight: settings.activeFileFontColorLight,
				bgColorLight: settings.activeFileBgColorLight,
				fontColorDark: settings.activeFileFontColorDark,
				bgColorDark: settings.activeFileBgColorDark,
			},
			dark,
		);
		if (style.font || style.bg) {
			navFile.set(activePath, style);
			activeFileStyled = true;
		}
	}

	// 6. Hierarchy — highlights the active file and its ancestor folders;
	// overrides every rule above (including explicit colors) for paths in the
	// active file's own trail. If active-file highlighting already styled the
	// active file, its colors win there and hierarchy applies to ancestors only.
	if (settings.hierarchyEnabled && activePath) {
		const style = pickColors(
			{
				fontColorLight: settings.hierarchyFontColorLight,
				bgColorLight: settings.hierarchyBgColorLight,
				fontColorDark: settings.hierarchyFontColorDark,
				bgColorDark: settings.hierarchyBgColorDark,
			},
			dark,
		);
		if (style.font || style.bg) {
			const ancestors = ancestorsOf(activePath);
			for (const p of ancestors) navFolder.set(p, style);
			if (settings.hierarchyShadeTree) {
				for (const a of ancestors) {
					for (const p of index.folders.get(a) ?? []) navFolder.set(p, style);
					for (const p of index.files.get(a) ?? []) {
						// The active file itself is handled below, respecting
						// activeFileStyled so its own highlight isn't clobbered.
						if (p !== activePath) navFile.set(p, style);
					}
				}
			}
			if (!activeFileStyled) navFile.set(activePath, style);
		}
	}

	return { navFile, navFolder, tab };
}

/** Convenience: every tier in one call. */
export function evaluateRules(input: StaticInputs & { activePath: string }): StaticResult {
	const res = computeStaticStyles(input);
	return {
		...res,
		maps: applyDynamicTiers(res.maps, input.settings, input.activePath, input.dark, res.index),
	};
}
