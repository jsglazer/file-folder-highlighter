// "" = use Obsidian default for that theme.
export interface ThemedColors {
	fontColorLight: string;
	bgColorLight: string;
	fontColorDark: string;
	bgColorDark: string;
}

export interface ColorCombo extends ThemedColors {
	id: string;
	name: string;
	applyToTab?: boolean;
}

export interface FileColorEntry {
	path: string;
	comboId: string;
}

export interface RegexRule extends ThemedColors {
	id: string;
	name: string;
	pattern: string;
	appliesTo: 'files' | 'folders' | 'both';
	/**
	 * What the pattern is tested against. 'name' (the default, and what older
	 * settings files imply) uses the file basename / folder name; 'path' uses
	 * the full vault path with the file extension stripped, so patterns can
	 * match e.g. "Classes/2026/Bio/Bio Notes".
	 */
	matchTarget?: 'name' | 'path';
	applyToTab?: boolean;
	/** Whether formatting applies to the Navigation Panel; undefined/absent means true (legacy default). */
	applyToNav?: boolean;
	/**
	 * When appliesTo is 'folders' or 'both' and a folder matches, also apply
	 * this rule's colors to every file and subfolder nested inside it (not
	 * just the matched folder's own row). Ignored for 'files' rules.
	 */
	shadeTree?: boolean;
}

export interface ConditionalRule extends ThemedColors {
	id: string;
	name: string;
	folderPattern: string;
	filePattern: string;
	condition: 'max' | 'min';
	applyToTab?: boolean;
}

export interface YamlRule extends ThemedColors {
	id: string;
	name: string;
	key: string;
	value: string;
}

// Highlights one exact folder path (not its contents) with its own colors.
// Same priority tier as explicit right-click assignments; hierarchy still
// overrides both.
export interface FolderHighlightRule extends ThemedColors {
	id: string;
	path: string;
}

export interface FileFolderHighlighterSettings {
	colorCombos: ColorCombo[];
	fileColors: FileColorEntry[];
	hierarchyEnabled: boolean;
	hierarchyFontColorLight: string;
	hierarchyBgColorLight: string;
	hierarchyFontColorDark: string;
	hierarchyBgColorDark: string;
	/** Also shade every file/subfolder nested inside each ancestor folder, not just the ancestor row itself. */
	hierarchyShadeTree: boolean;
	activeFileHighlightEnabled: boolean;
	activeFileFontColorLight: string;
	activeFileBgColorLight: string;
	activeFileFontColorDark: string;
	activeFileBgColorDark: string;
	regexRules: RegexRule[];
	yamlRules: YamlRule[];
	conditionalRules: ConditionalRule[];
	folderHighlightRules: FolderHighlightRule[];
}

export const DEFAULT_SETTINGS: FileFolderHighlighterSettings = {
	colorCombos: [],
	fileColors: [],
	hierarchyEnabled: false,
	hierarchyFontColorLight: '#ffffff',
	hierarchyBgColorLight: '#2c7be5',
	hierarchyFontColorDark: '#ffffff',
	hierarchyBgColorDark: '#2c7be5',
	hierarchyShadeTree: false,
	activeFileHighlightEnabled: false,
	activeFileFontColorLight: '#ffffff',
	activeFileBgColorLight: '#e67e22',
	activeFileFontColorDark: '#ffffff',
	activeFileBgColorDark: '#e67e22',
	regexRules: [],
	yamlRules: [],
	conditionalRules: [],
	folderHighlightRules: [],
};

/**
 * Pre-1.3.0 data used a single fontColor/bgColor pair per entry. Lifts any
 * such legacy fields onto the new Light/Dark pair (same color for both
 * themes, matching prior behavior) so existing data.json files keep working.
 */
function migrateThemedColors(entry: Record<string, unknown>): Record<string, unknown> {
	const out = { ...entry };
	const legacyFont = out['fontColor'];
	if (typeof legacyFont === 'string') {
		if (out['fontColorLight'] === undefined) out['fontColorLight'] = legacyFont;
		if (out['fontColorDark'] === undefined) out['fontColorDark'] = legacyFont;
		delete out['fontColor'];
	}
	const legacyBg = out['bgColor'];
	if (typeof legacyBg === 'string') {
		if (out['bgColorLight'] === undefined) out['bgColorLight'] = legacyBg;
		if (out['bgColorDark'] === undefined) out['bgColorDark'] = legacyBg;
		delete out['bgColor'];
	}
	return out;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

export function migrateSettings(raw: unknown): FileFolderHighlighterSettings {
	const data: Record<string, unknown> = isObject(raw) ? { ...raw } : {};

	// Every list key is coerced to a fresh array of objects: a corrupt or
	// hand-edited data.json (e.g. "fileColors": {}) must not reach the
	// .some/.filter/for…of calls in onload, and absent keys must not hand back
	// DEFAULT_SETTINGS' own array instances for later push() calls to mutate.
	const arr = (v: unknown): Record<string, unknown>[] =>
		Array.isArray(v) ? v.filter(isObject).map((e) => ({ ...e })) : [];
	data['fileColors'] = arr(data['fileColors']);
	for (const key of [
		'colorCombos',
		'regexRules',
		'yamlRules',
		'conditionalRules',
		'folderHighlightRules',
	] as const) {
		data[key] = arr(data[key]).map(migrateThemedColors);
	}

	const legacyHierarchyFont = data['hierarchyFontColor'];
	if (typeof legacyHierarchyFont === 'string') {
		if (data['hierarchyFontColorLight'] === undefined)
			data['hierarchyFontColorLight'] = legacyHierarchyFont;
		if (data['hierarchyFontColorDark'] === undefined)
			data['hierarchyFontColorDark'] = legacyHierarchyFont;
		delete data['hierarchyFontColor'];
	}
	const legacyHierarchyBg = data['hierarchyBgColor'];
	if (typeof legacyHierarchyBg === 'string') {
		if (data['hierarchyBgColorLight'] === undefined)
			data['hierarchyBgColorLight'] = legacyHierarchyBg;
		if (data['hierarchyBgColorDark'] === undefined)
			data['hierarchyBgColorDark'] = legacyHierarchyBg;
		delete data['hierarchyBgColor'];
	}

	return Object.assign({}, DEFAULT_SETTINGS, data);
}

/**
 * Rewrites `path` on every entry at or under `oldPath` after a vault rename.
 * Folder renames must also move descendants: Obsidian does not guarantee
 * per-child rename events. Mutates in place; returns whether anything changed.
 */
export function rewritePathsOnRename(
	entries: { path: string }[],
	oldPath: string,
	newPath: string,
): boolean {
	const prefix = oldPath + '/';
	let changed = false;
	for (const entry of entries) {
		if (entry.path === oldPath) {
			entry.path = newPath;
			changed = true;
		} else if (entry.path.startsWith(prefix)) {
			entry.path = newPath + '/' + entry.path.slice(prefix.length);
			changed = true;
		}
	}
	return changed;
}

/** Drops every entry at or under a deleted path; returns a new array. */
export function removePathsOnDelete<T extends { path: string }>(entries: T[], path: string): T[] {
	const prefix = path + '/';
	return entries.filter((e) => e.path !== path && !e.path.startsWith(prefix));
}

/**
 * Removes the entry with `id` in place. Looking up by id (not a render-time
 * index) means a double-clicked delete can't remove the neighbouring entry;
 * returns false when the entry is already gone.
 */
export function removeById<T extends { id: string }>(entries: T[], id: string): boolean {
	const idx = entries.findIndex((e) => e.id === id);
	if (idx < 0) return false;
	entries.splice(idx, 1);
	return true;
}

// Drops a trailing file extension from a vault path, leaving the directories
// intact: "Classes/2026/Bio/Bio Notes.md" → "Classes/2026/Bio/Bio Notes".
// A dot in a folder name, or a leading-dot filename, is left alone.
export function stripExtension(path: string): string {
	const slash = path.lastIndexOf('/');
	const dot = path.lastIndexOf('.');
	return dot > slash + 1 ? path.slice(0, dot) : path;
}
