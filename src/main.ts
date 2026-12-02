import {
	Plugin,
	TFile,
	TFolder,
	TAbstractFile,
	Menu,
	MenuItem,
	Notice,
	WorkspaceLeaf,
	debounce,
} from 'obsidian';
import {
	FileFolderHighlighterSettings,
	ThemedColors,
	migrateSettings,
	removePathsOnDelete,
	rewritePathsOnRename,
} from './settings';
import {
	DescendantIndex,
	EngineFile,
	EngineFolder,
	NavStyle,
	StyleMaps,
	applyDynamicTiers,
	computeStaticStyles,
	pickColors,
} from './engine';
import { FileFolderHighlighterSettingTab } from './settingsTab';
import { TimerRegistry } from './timers';

// Undocumented leaf members used for tab-header styling, narrowed to the
// shapes we actually read so the rest of the code stays type-safe.
interface TabLeaf {
	tabHeaderEl?: HTMLElement;
	tabHeaderInnerTitleEl?: HTMLElement;
}

// Undocumented MenuItem.setSubmenu(); guarded by a capability check before use.
interface MenuItemWithSubmenu {
	setSubmenu(): Menu;
}

export default class FileFolderHighlighterPlugin extends Plugin {
	settings!: FileFolderHighlighterSettings;
	private currentActiveFilePath: string = '';

	// Path → style maps computed by updateStyles(); applyStyles() reads them so
	// re-applying after a DOM rebuild never has to re-evaluate the rules.
	private navFileStyles: Map<string, NavStyle> = new Map();
	private navFolderStyles: Map<string, NavStyle> = new Map();
	private tabStyleMap: Map<string, NavStyle> = new Map();

	// Elements we've applied inline styles to, tracked so teardown is exact and
	// works across popout windows without scanning any document.
	private styledEls: Set<HTMLElement> = new Set();

	private explorerObserver: MutationObserver | null = null;
	private observedContainers: Set<HTMLElement> = new Set();

	// Tiers 1–4 (rules × vault) cached between rule/vault/theme changes so a
	// leaf change only re-runs the active-file and hierarchy tiers.
	private staticCache: { maps: StyleMaps; index: DescendantIndex; dark: boolean } | null = null;
	private warnedSlowRules: Set<string> = new Set();

	// Deferred re-apply timers, cleared on unload so none fires on a dead plugin.
	private timers = new TimerRegistry();

	private debouncedUpdate = debounce(() => this.updateStyles(), 250, true);
	// Re-apply (no rule re-evaluation) when the file-explorer DOM changes.
	private debouncedApply = debounce(() => this.applyStyles(), 50, true);
	// Leaf changes only affect the active-file and hierarchy tiers.
	private debouncedDynamic = debounce(() => this.refreshDynamic(), 250, true);

	/** Debounced save + refresh for rapid-fire settings inputs (typing, color drag). */
	scheduleSaveAndUpdate = debounce(
		() => {
			this.saveSettings().catch(console.error);
			this.updateStyles();
		},
		250,
		true,
	);

	async onload() {
		await this.loadSettings();

		this.addSettingTab(new FileFolderHighlighterSettingTab(this.app, this));

		this.addCommand({
			id: 'toggle-hierarchy-highlighting',
			name: 'Toggle hierarchy highlighting',
			callback: async () => {
				this.settings.hierarchyEnabled = !this.settings.hierarchyEnabled;
				await this.saveSettings();
				this.updateStyles();
				new Notice(
					`Hierarchy highlighting ${this.settings.hierarchyEnabled ? 'enabled' : 'disabled'}`,
				);
			},
		});

		this.addCommand({
			id: 'toggle-active-file-highlighting',
			name: 'Toggle active file highlighting',
			callback: async () => {
				this.settings.activeFileHighlightEnabled = !this.settings.activeFileHighlightEnabled;
				await this.saveSettings();
				this.updateStyles();
				new Notice(
					`Active file highlighting ${this.settings.activeFileHighlightEnabled ? 'enabled' : 'disabled'}`,
				);
			},
		});

		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file) => {
				this.buildColorMenu(menu, file);
			}),
		);

		this.registerEvent(
			this.app.workspace.on('active-leaf-change', () => {
				this.updateHierarchy();
				this.applyStyles();
				// Schedule deferred to capture asynchronous view attachment
				this.timers.schedule(() => this.applyStyles(), 100);
			}),
		);

		this.registerEvent(
			this.app.vault.on('create', () => {
				this.debouncedUpdate();
			}),
		);

		this.registerEvent(
			this.app.vault.on('rename', async (file, oldPath) => {
				// Explicit assignments and folder-highlight rules both store exact
				// paths, so both follow the rename (descendants included).
				const a = rewritePathsOnRename(this.settings.fileColors, oldPath, file.path);
				const b = rewritePathsOnRename(this.settings.folderHighlightRules, oldPath, file.path);
				if (a || b) await this.saveSettings();
				this.debouncedUpdate();
			}),
		);

		this.registerEvent(
			this.app.vault.on('delete', async (file) => {
				const s = this.settings;
				const before = s.fileColors.length + s.folderHighlightRules.length;
				s.fileColors = removePathsOnDelete(s.fileColors, file.path);
				s.folderHighlightRules = removePathsOnDelete(s.folderHighlightRules, file.path);
				if (s.fileColors.length + s.folderHighlightRules.length !== before) {
					await this.saveSettings();
				}
				this.debouncedUpdate();
			}),
		);

		this.registerEvent(
			this.app.metadataCache.on('changed', () => {
				if (this.settings.yamlRules.length === 0) return;
				this.debouncedUpdate();
			}),
		);

		this.registerEvent(
			this.app.workspace.on('layout-change', () => {
				// New file-explorer/tab DOM may have appeared; reconnect the observer
				// and re-apply the cached styles.
				this.setupExplorerObserver();
				this.applyStyles();
				// Schedule deferred to capture asynchronous view attachment
				this.timers.schedule(() => {
					this.setupExplorerObserver();
					this.applyStyles();
				}, 100);
			}),
		);

		this.app.workspace.onLayoutReady(() => {
			this.updateHierarchy();
			this.updateStyles();
			this.setupExplorerObserver();
			this.timers.schedule(() => {
				this.setupExplorerObserver();
				this.applyStyles();
			}, 100);
		});

		this.registerDomEvent(window, 'focus', () => {
			this.applyStyles();
		});

		// Re-evaluate colors when the user switches between light/dark theme.
		this.registerEvent(
			this.app.workspace.on('css-change', () => {
				this.updateStyles();
			}),
		);
	}

	onunload() {
		this.timers.dispose();
		this.debouncedUpdate.cancel();
		this.debouncedDynamic.cancel();
		this.debouncedApply.cancel();
		this.scheduleSaveAndUpdate.cancel();
		this.explorerObserver?.disconnect();
		this.explorerObserver = null;
		this.clearAppliedStyles();
		// Persist any change captured by a still-pending debounced save.
		void this.saveSettings();
	}

	async loadSettings() {
		this.settings = migrateSettings(await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	private buildColorMenu(menu: Menu, file: TAbstractFile) {
		const hasColor = this.settings.fileColors.some((e) => e.path === file.path);
		if (this.settings.colorCombos.length === 0 && !hasColor) return;

		// setSubmenu is an undocumented API; degrade to flat menu items rather
		// than throwing inside the file-menu builder if Obsidian removes it.
		const proto = MenuItem.prototype as Partial<MenuItemWithSubmenu>;
		const hasSubmenu = typeof proto.setSubmenu === 'function';
		if (!hasSubmenu) {
			this.settings.colorCombos.forEach((combo) => {
				menu.addItem((item: MenuItem) => {
					item
						.setTitle(`Color: ${combo.name || 'Unnamed'}`)
						.setSection('ffh-colors')
						.onClick(async () => {
							await this.setFileColor(file.path, combo.id);
						});
				});
			});
			if (hasColor) {
				menu.addItem((item: MenuItem) => {
					item
						.setTitle('Clear color')
						.setIcon('x-circle')
						.setSection('ffh-colors')
						.onClick(async () => {
							await this.clearFileColor(file.path);
						});
				});
			}
			return;
		}

		menu.addItem((item: MenuItem) => {
			item.setTitle('File/folder color options').setSection('ffh-colors');
			const submenu = (item as unknown as MenuItemWithSubmenu).setSubmenu();

			this.settings.colorCombos.forEach((combo) => {
				submenu.addItem((subItem: MenuItem) => {
					const title = createFragment((frag) => {
						const span = frag.createSpan({ text: combo.name || 'Unnamed' });
						const { font, bg } = this.pickColors(combo);
						if (font || bg) {
							span.addClass('ffh-menu-swatch');
							span.setCssProps({
								...(font ? { '--ffh-swatch-font': font } : {}),
								...(bg ? { '--ffh-swatch-bg': bg } : {}),
							});
						}
					});
					subItem.setTitle(title).onClick(async () => {
						await this.setFileColor(file.path, combo.id);
					});
				});
			});

			if (hasColor) {
				submenu.addItem((subItem: MenuItem) => {
					subItem
						.setTitle('Clear color')
						.setIcon('x-circle')
						.onClick(async () => {
							await this.clearFileColor(file.path);
						});
				});
			}
		});
	}

	async setFileColor(path: string, comboId: string) {
		const idx = this.settings.fileColors.findIndex((e) => e.path === path);
		if (idx >= 0) {
			this.settings.fileColors[idx].comboId = comboId;
		} else {
			this.settings.fileColors.push({ path, comboId });
		}
		await this.saveSettings();
		this.updateStyles();
	}

	async clearFileColor(path: string) {
		this.settings.fileColors = this.settings.fileColors.filter((e) => e.path !== path);
		await this.saveSettings();
		this.updateStyles();
	}

	private updateHierarchy() {
		this.currentActiveFilePath = this.app.workspace.getActiveFile()?.path ?? '';
		// Paths are kept current on every leaf change so enabling either feature
		// later works immediately, but styles only need refreshing when enabled.
		if (this.settings.hierarchyEnabled || this.settings.activeFileHighlightEnabled) {
			this.debouncedDynamic();
		}
	}

	private isDarkTheme(): boolean {
		return activeDocument.body.classList.contains('theme-dark');
	}

	/** Resolves a rule's Light/Dark pair down to the colors active for the current theme. */
	private pickColors(t: ThemedColors): NavStyle {
		return pickColors(t, this.isDarkTheme());
	}

	/**
	 * Full re-evaluation: rebuilds the static (tiers 1–4) cache from the vault
	 * and rules, then layers the active-file tiers on top. Call whenever rules,
	 * vault contents, frontmatter or theme change.
	 */
	updateStyles() {
		if (this.timers.isDisposed) return;
		const tfiles = this.app.vault.getFiles();
		const byPath = new Map(tfiles.map((f) => [f.path, f]));
		const files: EngineFile[] = tfiles.map((f) => ({
			path: f.path,
			basename: f.basename,
			parent: f.parent?.path ?? '',
		}));
		const folders: EngineFolder[] = this.getAllFolders().map((f) => ({
			path: f.path,
			name: f.name,
		}));
		const dark = this.isDarkTheme();
		const res = computeStaticStyles({
			settings: this.settings,
			files,
			folders,
			dark,
			getFrontmatter: (path) => {
				const file = byPath.get(path);
				return file ? this.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
			},
		});
		this.staticCache = { maps: res.maps, index: res.index, dark };
		this.reportSlowRules(res.slowRules);
		this.refreshDynamic();
	}

	/**
	 * Re-runs only the hierarchy and active-file tiers over the cached static
	 * maps — what a leaf change needs. Falls back to a full update if the cache
	 * is missing or was built for the other theme.
	 */
	private refreshDynamic() {
		if (this.timers.isDisposed) return;
		const cache = this.staticCache;
		if (!cache || cache.dark !== this.isDarkTheme()) {
			this.updateStyles();
			return;
		}
		const maps = applyDynamicTiers(
			cache.maps,
			this.settings,
			this.currentActiveFilePath,
			cache.dark,
			cache.index,
		);
		this.navFileStyles = maps.navFile;
		this.navFolderStyles = maps.navFolder;
		this.tabStyleMap = maps.tab;
		this.applyStyles();
	}

	/** Warns once per rule whose pattern was abandoned for exceeding the regex time budget. */
	private reportSlowRules(ids: string[]) {
		for (const id of ids) {
			if (this.warnedSlowRules.has(id)) continue;
			this.warnedSlowRules.add(id);
			const rule =
				this.settings.regexRules.find((r) => r.id === id) ??
				this.settings.conditionalRules.find((r) => r.id === id);
			const name = rule?.name || 'Unnamed';
			console.warn(`[file-folder-highlighter] Rule "${name}" skipped: pattern too slow`);
			new Notice(
				`File/Folder Highlighter: rule "${name}" was skipped because its pattern is too slow. Simplify nested quantifiers like (a+)+.`,
			);
		}
	}

	private getFileExplorerContainers(): HTMLElement[] {
		return this.app.workspace.getLeavesOfType('file-explorer').map((l) => l.view.containerEl);
	}

	private setupExplorerObserver() {
		const containers = this.getFileExplorerContainers();
		const currentSet = new Set(containers);

		// Check if the containers are exactly the same as the observed ones
		let same = currentSet.size === this.observedContainers.size;
		if (same) {
			for (const c of containers) {
				if (!this.observedContainers.has(c)) {
					same = false;
					break;
				}
			}
		}

		if (same) return;

		this.explorerObserver?.disconnect();
		this.observedContainers = currentSet;

		if (containers.length === 0) {
			this.explorerObserver = null;
			return;
		}

		// The explorer rebuilds title nodes on folder expand/collapse and while
		// virtualizing on scroll, so re-apply inline styles when its DOM changes.
		// We observe childList only — our own style/class changes are attribute
		// mutations and won't retrigger this.
		this.explorerObserver = new MutationObserver(() => this.debouncedApply());
		for (const c of containers) {
			this.explorerObserver.observe(c, { childList: true, subtree: true });
		}
	}

	private applyStyles() {
		// A late timer or observer callback must not restyle the DOM (or create
		// a new observer) after the plugin has unloaded.
		if (this.timers.isDisposed) return;
		this.setupExplorerObserver();
		this.clearAppliedStyles();
		this.applyNavStyles();
		this.applyTabStyles();
	}

	private applyTo(el: HTMLElement, style: NavStyle) {
		// !important is required because some themes set nav/tab title colors with
		// !important (notably Obsidian's active-tab title color).
		if (style.font) el.style.setProperty('color', style.font, 'important');
		if (style.bg) el.style.setProperty('background-color', style.bg, 'important');
		el.addClass('ffh-styled');
		this.styledEls.add(el);
	}

	private clearAppliedStyles() {
		for (const el of this.styledEls) {
			el.style.removeProperty('color');
			el.style.removeProperty('background-color');
			el.removeClass('ffh-styled');
		}
		this.styledEls.clear();
	}

	private applyNavStyles() {
		if (this.navFileStyles.size === 0 && this.navFolderStyles.size === 0) return;
		for (const container of this.getFileExplorerContainers()) {
			container.querySelectorAll<HTMLElement>('.nav-file-title').forEach((el) => {
				const path = el.getAttribute('data-path');
				if (!path) return;
				const style = this.navFileStyles.get(path);
				if (style) this.applyTo(el, style);
			});
			container.querySelectorAll<HTMLElement>('.nav-folder-title').forEach((el) => {
				const path = el.getAttribute('data-path');
				if (!path) return;
				const style = this.navFolderStyles.get(path);
				if (style) this.applyTo(el, style);
			});
		}
	}

	private applyTabStyles() {
		if (this.tabStyleMap.size === 0) return;
		this.app.workspace.iterateAllLeaves((leaf: WorkspaceLeaf) => {
			const file = (leaf.view as { file?: TFile }).file;
			if (!file) return;
			const style = this.tabStyleMap.get(file.path);
			if (!style) return;
			// Prefer the inner title element so Obsidian's active/inactive tab
			// background indicator (which lives on tabHeaderEl, not the inner title)
			// stays visible; both members are undocumented, hence the guards.
			const tl = leaf as unknown as TabLeaf;
			const target = tl.tabHeaderInnerTitleEl ?? tl.tabHeaderEl;
			if (!target) return;
			this.applyTo(target, style);
		});
	}

	getAllFolders(): TFolder[] {
		return this.app.vault
			.getAllLoadedFiles()
			.filter((f): f is TFolder => f instanceof TFolder && f.path !== '/' && f.path !== '');
	}
}
