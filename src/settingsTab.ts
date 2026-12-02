import { App, PluginSettingTab, Setting, debounce } from 'obsidian';
import FileFolderHighlighterPlugin from './main';
import {
	ColorCombo,
	RegexRule,
	YamlRule,
	ConditionalRule,
	FolderHighlightRule,
	ThemedColors,
	removeById,
} from './settings';
import { RegexBudget, collectRegexMatches, compileRegex, hasNestedQuantifier } from './engine';

function genId(): string {
	if (typeof window.crypto?.randomUUID === 'function') {
		return window.crypto.randomUUID();
	}
	return Math.random().toString(36).substring(2, 9) + Date.now().toString(36);
}

function pickRandom<T>(arr: T[], n: number): T[] {
	const copy = [...arr];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[copy[i], copy[j]] = [copy[j], copy[i]];
	}
	return copy.slice(0, n);
}

export class FileFolderHighlighterSettingTab extends PluginSettingTab {
	plugin: FileFolderHighlighterPlugin;

	constructor(app: App, plugin: FileFolderHighlighterPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		// ── Color Combinations ────────────────────────────────────────────────────
		new Setting(containerEl).setName('Color combinations').setHeading();
		containerEl.createEl('p', {
			text: 'Named color combinations you can assign to files and folders via right-click. Leave font or background unset to keep the Obsidian default. Each color has separate light and dark theme variants.',
			cls: 'setting-item-description',
		});

		const combosEl = containerEl.createDiv('hh-list');
		this.renderCombos(combosEl);

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText('Add combination')
				.setCta()
				.onClick(async () => {
					this.plugin.settings.colorCombos.push({
						id: genId(),
						name: 'New combination',
						fontColorLight: '#ffffff',
						bgColorLight: '#4a90d9',
						fontColorDark: '#ffffff',
						bgColorDark: '#4a90d9',
					});
					await this.plugin.saveSettings();
					this.renderCombos(combosEl);
					this.plugin.updateStyles();
				}),
		);

		// ── Folder Highlighting ──────────────────────────────────────────────────
		new Setting(containerEl).setName('Folder highlighting').setHeading();
		containerEl.createEl('p', {
			text: 'Highlight specific folders by exact path. Same priority as colors assigned via right-click; hierarchy highlighting (below) still overrides both for the active file’s own folder trail.',
			cls: 'setting-item-description',
		});

		const folderHighlightsEl = containerEl.createDiv('hh-list');
		this.renderFolderHighlightRules(folderHighlightsEl);

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText('Add folder rule')
				.setCta()
				.onClick(async () => {
					this.plugin.settings.folderHighlightRules.push({
						id: genId(),
						path: '',
						fontColorLight: '#ffffff',
						bgColorLight: '#16a085',
						fontColorDark: '#ffffff',
						bgColorDark: '#16a085',
					});
					await this.plugin.saveSettings();
					this.renderFolderHighlightRules(folderHighlightsEl);
				}),
		);

		// ── Hierarchy Highlighting ────────────────────────────────────────────────
		new Setting(containerEl).setName('Hierarchy highlighting').setHeading();

		new Setting(containerEl)
			.setName('Enable')
			.setDesc(
				'Highlight all ancestor folders of the currently active file. Takes precedence over every other rule, including manually assigned colors.',
			)
			.addToggle((t) =>
				t.setValue(this.plugin.settings.hierarchyEnabled).onChange(async (v) => {
					this.plugin.settings.hierarchyEnabled = v;
					await this.plugin.saveSettings();
					this.plugin.updateStyles();
				}),
			);

		new Setting(containerEl)
			.setName('Shade entire tree')
			.setDesc(
				'Also shade every file and subfolder nested inside each ancestor folder, not just the ancestor folder itself.',
			)
			.addToggle((t) =>
				t.setValue(this.plugin.settings.hierarchyShadeTree).onChange(async (v) => {
					this.plugin.settings.hierarchyShadeTree = v;
					await this.plugin.saveSettings();
					this.plugin.updateStyles();
				}),
			);

		const hierFontRow = new Setting(containerEl)
			.setName('Font color')
			.setDesc('Leave unset to use the Obsidian default.');
		const hierFontPair = hierFontRow.controlEl.createDiv('hh-color-pair');
		this.addColorSwatch(
			hierFontPair,
			'Light',
			this.plugin.settings.hierarchyFontColorLight,
			(v) => {
				this.plugin.settings.hierarchyFontColorLight = v;
				this.plugin.scheduleSaveAndUpdate();
			},
		);
		this.addColorSwatch(hierFontPair, 'Dark', this.plugin.settings.hierarchyFontColorDark, (v) => {
			this.plugin.settings.hierarchyFontColorDark = v;
			this.plugin.scheduleSaveAndUpdate();
		});

		const hierBgRow = new Setting(containerEl)
			.setName('Background color')
			.setDesc('Leave unset to use the Obsidian default.');
		const hierBgPair = hierBgRow.controlEl.createDiv('hh-color-pair');
		this.addColorSwatch(hierBgPair, 'Light', this.plugin.settings.hierarchyBgColorLight, (v) => {
			this.plugin.settings.hierarchyBgColorLight = v;
			this.plugin.scheduleSaveAndUpdate();
		});
		this.addColorSwatch(hierBgPair, 'Dark', this.plugin.settings.hierarchyBgColorDark, (v) => {
			this.plugin.settings.hierarchyBgColorDark = v;
			this.plugin.scheduleSaveAndUpdate();
		});

		// ── Active File Highlighting ─────────────────────────────────────────────
		new Setting(containerEl).setName('Active file highlighting').setHeading();

		new Setting(containerEl)
			.setName('Enable')
			.setDesc(
				'Highlight the currently active file with its own colors, separate from the ancestor-folder colors above. Works independently of hierarchy highlighting and takes precedence over every other rule for the active file.',
			)
			.addToggle((t) =>
				t.setValue(this.plugin.settings.activeFileHighlightEnabled).onChange(async (v) => {
					this.plugin.settings.activeFileHighlightEnabled = v;
					await this.plugin.saveSettings();
					this.plugin.updateStyles();
				}),
			);

		const activeFileFontRow = new Setting(containerEl)
			.setName('Font color')
			.setDesc('Leave unset to use the Obsidian default.');
		const activeFileFontPair = activeFileFontRow.controlEl.createDiv('hh-color-pair');
		this.addColorSwatch(
			activeFileFontPair,
			'Light',
			this.plugin.settings.activeFileFontColorLight,
			(v) => {
				this.plugin.settings.activeFileFontColorLight = v;
				this.plugin.scheduleSaveAndUpdate();
			},
		);
		this.addColorSwatch(
			activeFileFontPair,
			'Dark',
			this.plugin.settings.activeFileFontColorDark,
			(v) => {
				this.plugin.settings.activeFileFontColorDark = v;
				this.plugin.scheduleSaveAndUpdate();
			},
		);

		const activeFileBgRow = new Setting(containerEl)
			.setName('Background color')
			.setDesc('Leave unset to use the Obsidian default.');
		const activeFileBgPair = activeFileBgRow.controlEl.createDiv('hh-color-pair');
		this.addColorSwatch(
			activeFileBgPair,
			'Light',
			this.plugin.settings.activeFileBgColorLight,
			(v) => {
				this.plugin.settings.activeFileBgColorLight = v;
				this.plugin.scheduleSaveAndUpdate();
			},
		);
		this.addColorSwatch(
			activeFileBgPair,
			'Dark',
			this.plugin.settings.activeFileBgColorDark,
			(v) => {
				this.plugin.settings.activeFileBgColorDark = v;
				this.plugin.scheduleSaveAndUpdate();
			},
		);

		// ── Regex Rules ───────────────────────────────────────────────────────────
		new Setting(containerEl).setName('Regex highlighting rules').setHeading();
		containerEl.createEl('p', {
			text: 'Apply colors to files or folders whose names match a regular expression.',
			cls: 'setting-item-description',
		});
		containerEl.createEl('p', {
			text: 'Switch a rule from name to full path to test the whole vault path instead of just the name — the file extension is stripped, so the pattern "classes/.+/(.+)/\\1 notes$" matches classes/2026/bio/bio notes.md.',
			cls: 'setting-item-description',
		});

		const rulesEl = containerEl.createDiv('hh-list');
		this.renderRules(rulesEl);

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText('Add rule')
				.setCta()
				.onClick(async () => {
					this.plugin.settings.regexRules.push({
						id: genId(),
						name: 'New rule',
						pattern: '',
						fontColorLight: '#ffffff',
						bgColorLight: '#e74c3c',
						fontColorDark: '#ffffff',
						bgColorDark: '#e74c3c',
						appliesTo: 'both',
						matchTarget: 'name',
					});
					await this.plugin.saveSettings();
					this.renderRules(rulesEl);
				}),
		);

		// ── YAML Rules ───────────────────────────────────────────────────────────
		new Setting(containerEl).setName('YAML frontmatter rules').setHeading();
		containerEl.createEl('p', {
			text: 'Apply colors to files whose frontmatter contains a specific key/value pair (e.g. Status: Refine). Files only — folders have no frontmatter.',
			cls: 'setting-item-description',
		});

		const yamlRulesEl = containerEl.createDiv('hh-list');
		this.renderYamlRules(yamlRulesEl);

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText('Add YAML rule')
				.setCta()
				.onClick(async () => {
					this.plugin.settings.yamlRules.push({
						id: genId(),
						name: 'New rule',
						key: '',
						value: '',
						fontColorLight: '#ffffff',
						bgColorLight: '#27ae60',
						fontColorDark: '#ffffff',
						bgColorDark: '#27ae60',
					});
					await this.plugin.saveSettings();
					this.renderYamlRules(yamlRulesEl);
				}),
		);

		// ── Conditional Rules ─────────────────────────────────────────────────────
		new Setting(containerEl).setName('Conditional highlighting rules').setHeading();
		containerEl.createEl('p', {
			text: 'Highlight the file with the highest or lowest numeric value in folders matching a name pattern.',
			cls: 'setting-item-description',
		});
		containerEl.createEl('p', {
			text: 'Example: folder pattern "^updates$", file pattern "update(\\d+)" with condition max highlights the latest update file in every updates folder.',
			cls: 'setting-item-description',
		});

		const condRulesEl = containerEl.createDiv('hh-list');
		this.renderConditionalRules(condRulesEl);

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText('Add conditional rule')
				.setCta()
				.onClick(async () => {
					this.plugin.settings.conditionalRules.push({
						id: genId(),
						name: 'New rule',
						fontColorLight: '#ffffff',
						bgColorLight: '#9b59b6',
						fontColorDark: '#ffffff',
						bgColorDark: '#9b59b6',
						folderPattern: '',
						filePattern: '',
						condition: 'max',
					});
					await this.plugin.saveSettings();
					this.renderConditionalRules(condRulesEl);
				}),
		);
	}

	// ── Combo list ──────────────────────────────────────────────────────────────

	private renderCombos(container: HTMLElement) {
		container.empty();

		if (this.plugin.settings.colorCombos.length === 0) {
			container.createEl('p', {
				text: 'No combinations defined.',
				cls: 'setting-item-description hh-empty',
			});
			return;
		}

		this.plugin.settings.colorCombos.forEach((combo: ColorCombo) => {
			const row = container.createDiv('hh-row');

			// Created detached and appended later so listeners below can close over
			// it while it still renders after the color inputs.
			const previewLight = createSpan({ cls: 'hh-preview', text: combo.name || 'Light' });
			previewLight.setCssStyles({
				color: combo.fontColorLight || '',
				backgroundColor: combo.bgColorLight || '',
			});
			const previewDark = createSpan({ cls: 'hh-preview', text: combo.name || 'Dark' });
			previewDark.setCssStyles({
				color: combo.fontColorDark || '',
				backgroundColor: combo.bgColorDark || '',
			});

			const nameInput = row.createEl('input', {
				cls: 'hh-input hh-name-input',
				placeholder: 'Name',
			});
			nameInput.type = 'text';
			nameInput.value = combo.name;
			nameInput.addEventListener('input', () => {
				combo.name = nameInput.value;
				previewLight.textContent = combo.name || 'Light';
				previewDark.textContent = combo.name || 'Dark';
				this.plugin.scheduleSaveAndUpdate();
			});

			this.addThemedColorInput(
				row,
				'Font',
				combo,
				'font',
				(v) => {
					combo.fontColorLight = v;
					previewLight.setCssStyles({ color: v });
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					combo.fontColorDark = v;
					previewDark.setCssStyles({ color: v });
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addThemedColorInput(
				row,
				'BG',
				combo,
				'bg',
				(v) => {
					combo.bgColorLight = v;
					previewLight.setCssStyles({ backgroundColor: v });
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					combo.bgColorDark = v;
					previewDark.setCssStyles({ backgroundColor: v });
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addTabToggle(row, combo);

			row.appendChild(previewLight);
			row.appendChild(previewDark);

			this.addDeleteButton(row, 'Delete combination', async () => {
				// By id, not render-time index: a double-click must not delete the
				// next combo (and strip its assignments).
				if (!removeById(this.plugin.settings.colorCombos, combo.id)) return;
				this.plugin.settings.fileColors = this.plugin.settings.fileColors.filter(
					(e) => e.comboId !== combo.id,
				);
				await this.plugin.saveSettings();
				this.renderCombos(container);
				this.plugin.updateStyles();
			});
		});
	}

	// ── Regex rule list ─────────────────────────────────────────────────────────

	private renderRules(container: HTMLElement) {
		container.empty();

		if (this.plugin.settings.regexRules.length === 0) {
			container.createEl('p', {
				text: 'No rules defined.',
				cls: 'setting-item-description hh-empty',
			});
			return;
		}

		this.plugin.settings.regexRules.forEach((rule: RegexRule) => {
			const group = container.createDiv('hh-rule-group');
			const row = group.createDiv('hh-row');

			const nameInput = row.createEl('input', {
				cls: 'hh-input hh-name-input',
				placeholder: 'Rule name',
			});
			nameInput.type = 'text';
			nameInput.value = rule.name;
			nameInput.addEventListener('input', () => {
				rule.name = nameInput.value;
				this.plugin.scheduleSaveAndUpdate();
			});

			const examplesEl = group.createDiv('hh-examples');
			const refreshExamples = () => this.renderRegexExamples(examplesEl, rule);
			refreshExamples();
			// Each preview re-scans the whole vault; while typing, wait for a pause.
			const refreshExamplesSoon = debounce(refreshExamples, 300, true);

			const patternInput = row.createEl('input', {
				cls: 'hh-input hh-pattern-input',
				placeholder: 'Regex pattern',
			});
			patternInput.type = 'text';
			patternInput.value = rule.pattern;
			this.applyPatternValidation(patternInput, rule.pattern);
			patternInput.addEventListener('input', () => {
				rule.pattern = patternInput.value;
				this.applyPatternValidation(patternInput, rule.pattern);
				this.plugin.scheduleSaveAndUpdate();
				refreshExamplesSoon();
			});

			const select = row.createEl('select', { cls: 'hh-select' });
			for (const [val, label] of [
				['files', 'Files'],
				['folders', 'Folders'],
				['both', 'Files & Folders'],
			] as [string, string][]) {
				const opt = select.createEl('option');
				opt.value = val;
				opt.textContent = label;
			}
			select.value = rule.appliesTo;
			select.addEventListener('change', () => {
				rule.appliesTo = select.value as 'files' | 'folders' | 'both';
				this.persist();
				refreshExamples();
				updateShadeTreeVisibility();
			});

			const targetSelect = row.createEl('select', { cls: 'hh-select' });
			for (const [val, label] of [
				['name', 'Name'],
				['path', 'Full path'],
			] as [string, string][]) {
				const opt = targetSelect.createEl('option');
				opt.value = val;
				opt.textContent = label;
			}
			targetSelect.value = rule.matchTarget ?? 'name';
			targetSelect.title =
				'Test the pattern against the file basename or folder name, or against the whole vault path with the file extension stripped.';
			targetSelect.addEventListener('change', () => {
				rule.matchTarget = targetSelect.value as 'name' | 'path';
				this.persist();
				refreshExamples();
			});

			this.addThemedColorInput(
				row,
				'Font',
				rule,
				'font',
				(v) => {
					rule.fontColorLight = v;
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					rule.fontColorDark = v;
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addThemedColorInput(
				row,
				'BG',
				rule,
				'bg',
				(v) => {
					rule.bgColorLight = v;
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					rule.bgColorDark = v;
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addNavToggle(row, rule);
			this.addTabToggle(row, rule);
			const shadeTreeWrap = this.addShadeTreeToggle(row, rule);
			const updateShadeTreeVisibility = () => {
				shadeTreeWrap.toggleClass('hh-hidden', rule.appliesTo === 'files');
			};
			updateShadeTreeVisibility();

			this.addDeleteButton(row, 'Delete rule', async () => {
				if (!removeById(this.plugin.settings.regexRules, rule.id)) return;
				await this.plugin.saveSettings();
				this.renderRules(container);
				this.plugin.updateStyles();
			});
		});
	}

	/** Shows up to 3 random vault paths currently matching a regex rule, below its name. */
	private renderRegexExamples(container: HTMLElement, rule: RegexRule): void {
		container.empty();
		if (!rule.pattern) return;

		const regex = compileRegex(rule.pattern);
		if (!regex) return;

		// Same matcher (and time budget) as the live highlighting, so the preview
		// can't drift from what is actually styled.
		const files = this.app.vault
			.getFiles()
			.map((f) => ({ path: f.path, basename: f.basename, parent: f.parent?.path ?? '' }));
		const folders = this.plugin.getAllFolders().map((f) => ({ path: f.path, name: f.name }));
		const budget = new RegexBudget(() => performance.now(), 500);
		const m = collectRegexMatches(rule, regex, files, folders, budget);
		if (m.aborted) {
			container.createEl('p', {
				text: 'Pattern is too slow to evaluate; it will be skipped.',
				cls: 'setting-item-description hh-empty',
			});
			return;
		}
		const candidates = [...m.files.map((f) => f.path), ...m.folders.map((f) => f.path + '/')];
		if (candidates.length === 0) return;

		const sample = pickRandom(candidates, 3);
		container.createEl('p', {
			text: `Matches: ${sample.join(', ')}`,
			cls: 'setting-item-description hh-empty',
		});
	}

	// ── YAML rule list ───────────────────────────────────────────────────────────

	private renderYamlRules(container: HTMLElement) {
		container.empty();

		if (this.plugin.settings.yamlRules.length === 0) {
			container.createEl('p', {
				text: 'No YAML rules defined.',
				cls: 'setting-item-description hh-empty',
			});
			return;
		}

		this.plugin.settings.yamlRules.forEach((rule: YamlRule) => {
			const row = container.createDiv('hh-row');

			const nameInput = row.createEl('input', {
				cls: 'hh-input hh-name-input',
				placeholder: 'Rule name',
			});
			nameInput.type = 'text';
			nameInput.value = rule.name;
			nameInput.addEventListener('input', () => {
				rule.name = nameInput.value;
				this.plugin.scheduleSaveAndUpdate();
			});

			const keyInput = row.createEl('input', { cls: 'hh-input hh-key-input', placeholder: 'Key' });
			keyInput.type = 'text';
			keyInput.value = rule.key;
			keyInput.addEventListener('input', () => {
				rule.key = keyInput.value.trim();
				this.plugin.scheduleSaveAndUpdate();
			});

			const sep = row.createEl('span', { text: ':', cls: 'hh-yaml-sep' });
			sep.setAttribute('aria-hidden', 'true');

			const valueInput = row.createEl('input', {
				cls: 'hh-input hh-value-input',
				placeholder: 'Value',
			});
			valueInput.type = 'text';
			valueInput.value = rule.value;
			valueInput.addEventListener('input', () => {
				rule.value = valueInput.value;
				this.plugin.scheduleSaveAndUpdate();
			});

			this.addThemedColorInput(
				row,
				'Font',
				rule,
				'font',
				(v) => {
					rule.fontColorLight = v;
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					rule.fontColorDark = v;
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addThemedColorInput(
				row,
				'BG',
				rule,
				'bg',
				(v) => {
					rule.bgColorLight = v;
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					rule.bgColorDark = v;
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addDeleteButton(row, 'Delete rule', async () => {
				if (!removeById(this.plugin.settings.yamlRules, rule.id)) return;
				await this.plugin.saveSettings();
				this.renderYamlRules(container);
				this.plugin.updateStyles();
			});
		});
	}

	// ── Conditional rule list ────────────────────────────────────────────────────

	private renderConditionalRules(container: HTMLElement) {
		container.empty();

		if (this.plugin.settings.conditionalRules.length === 0) {
			container.createEl('p', {
				text: 'No conditional rules defined.',
				cls: 'setting-item-description hh-empty',
			});
			return;
		}

		this.plugin.settings.conditionalRules.forEach((rule: ConditionalRule) => {
			const group = container.createDiv('hh-cond-group');

			// Row 1: name + delete
			const row1 = group.createDiv('hh-row hh-cond-header');

			const nameInput = row1.createEl('input', {
				cls: 'hh-input hh-name-input',
				placeholder: 'Rule name',
			});
			nameInput.type = 'text';
			nameInput.value = rule.name;
			nameInput.addEventListener('input', () => {
				rule.name = nameInput.value;
				this.plugin.scheduleSaveAndUpdate();
			});

			this.addDeleteButton(row1, 'Delete rule', async () => {
				if (!removeById(this.plugin.settings.conditionalRules, rule.id)) return;
				await this.plugin.saveSettings();
				this.renderConditionalRules(container);
				this.plugin.updateStyles();
			});

			// Row 2: patterns + condition + colors
			const row2 = group.createDiv('hh-row');

			const folderInput = row2.createEl('input', {
				cls: 'hh-input hh-pattern-input',
				placeholder: 'Folder name regex',
			});
			folderInput.type = 'text';
			folderInput.value = rule.folderPattern;
			this.applyPatternValidation(folderInput, rule.folderPattern);
			folderInput.addEventListener('input', () => {
				rule.folderPattern = folderInput.value;
				this.applyPatternValidation(folderInput, rule.folderPattern);
				this.plugin.scheduleSaveAndUpdate();
			});

			const fileInput = row2.createEl('input', {
				cls: 'hh-input hh-pattern-input',
				placeholder: 'File name regex (capture group = number)',
			});
			fileInput.type = 'text';
			fileInput.value = rule.filePattern;
			this.applyPatternValidation(fileInput, rule.filePattern, true);
			fileInput.addEventListener('input', () => {
				rule.filePattern = fileInput.value;
				this.applyPatternValidation(fileInput, rule.filePattern, true);
				this.plugin.scheduleSaveAndUpdate();
			});

			const condSelect = row2.createEl('select', { cls: 'hh-select hh-cond-select' });
			for (const [val, label] of [
				['max', 'Max'],
				['min', 'Min'],
			] as [string, string][]) {
				const opt = condSelect.createEl('option');
				opt.value = val;
				opt.textContent = label;
			}
			condSelect.value = rule.condition;
			condSelect.addEventListener('change', () => {
				rule.condition = condSelect.value as 'max' | 'min';
				this.persist();
			});

			this.addThemedColorInput(
				row2,
				'Font',
				rule,
				'font',
				(v) => {
					rule.fontColorLight = v;
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					rule.fontColorDark = v;
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addThemedColorInput(
				row2,
				'BG',
				rule,
				'bg',
				(v) => {
					rule.bgColorLight = v;
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					rule.bgColorDark = v;
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addTabToggle(row2, rule);
		});
	}

	// ── Folder highlight rule list ───────────────────────────────────────────────

	private renderFolderHighlightRules(container: HTMLElement) {
		container.empty();

		if (this.plugin.settings.folderHighlightRules.length === 0) {
			container.createEl('p', {
				text: 'No folder rules defined.',
				cls: 'setting-item-description hh-empty',
			});
			return;
		}

		const folderPaths = this.plugin.getAllFolders().map((f) => f.path);

		this.plugin.settings.folderHighlightRules.forEach((rule: FolderHighlightRule) => {
			const row = container.createDiv('hh-row');

			const listId = `hh-folder-list-${rule.id}`;
			const datalist = row.createEl('datalist');
			datalist.id = listId;
			for (const p of folderPaths) {
				datalist.createEl('option', { value: p });
			}

			const pathInput = row.createEl('input', {
				cls: 'hh-input hh-pattern-input',
				placeholder: 'Folder path',
			});
			pathInput.type = 'text';
			pathInput.value = rule.path;
			pathInput.setAttribute('list', listId);
			pathInput.addEventListener('input', () => {
				rule.path = pathInput.value.trim();
				this.plugin.scheduleSaveAndUpdate();
			});

			this.addThemedColorInput(
				row,
				'Font',
				rule,
				'font',
				(v) => {
					rule.fontColorLight = v;
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					rule.fontColorDark = v;
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addThemedColorInput(
				row,
				'BG',
				rule,
				'bg',
				(v) => {
					rule.bgColorLight = v;
					this.plugin.scheduleSaveAndUpdate();
				},
				(v) => {
					rule.bgColorDark = v;
					this.plugin.scheduleSaveAndUpdate();
				},
			);

			this.addDeleteButton(row, 'Delete folder rule', async () => {
				if (!removeById(this.plugin.settings.folderHighlightRules, rule.id)) return;
				await this.plugin.saveSettings();
				this.renderFolderHighlightRules(container);
				this.plugin.updateStyles();
			});
		});
	}

	// ── Helpers ─────────────────────────────────────────────────────────────────

	/** Immediate save + refresh for discrete changes (selects, checkboxes). */
	private persist(): void {
		this.plugin.updateStyles();
		this.plugin.saveSettings().catch((e) => console.error(e));
	}

	/** Renders a Font/BG label with a Light (☀) + Dark (🌙) color swatch pair beneath it. */
	private addThemedColorInput(
		parent: HTMLElement,
		label: string,
		entry: ThemedColors,
		prefix: 'font' | 'bg',
		onLightChange: (v: string) => void,
		onDarkChange: (v: string) => void,
	): void {
		const wrap = parent.createDiv('hh-color-wrap');
		if (label) wrap.createEl('span', { text: label, cls: 'hh-color-label' });

		const pair = wrap.createDiv('hh-color-pair');
		const lightKey = prefix === 'font' ? 'fontColorLight' : 'bgColorLight';
		const darkKey = prefix === 'font' ? 'fontColorDark' : 'bgColorDark';
		this.addColorSwatch(pair, 'Light', entry[lightKey], onLightChange);
		this.addColorSwatch(pair, 'Dark', entry[darkKey], onDarkChange);
	}

	private addColorSwatch(
		parent: HTMLElement,
		subLabel: string,
		value: string,
		onChange: (v: string) => void,
	): void {
		const slot = parent.createDiv('hh-color-slot');
		slot.createEl('span', { text: subLabel, cls: 'hh-color-sublabel' });

		const isSet = value !== '';

		const checkbox = slot.createEl('input');
		checkbox.type = 'checkbox';
		checkbox.checked = isSet;
		checkbox.classList.add('hh-color-toggle');
		checkbox.title = 'Use custom color';

		const input = slot.createEl('input', { cls: 'hh-color-input' });
		input.type = 'color';
		input.value = isSet ? value : '#ffffff';
		input.toggleClass('hh-hidden', !isSet);

		checkbox.addEventListener('change', () => {
			input.toggleClass('hh-hidden', !checkbox.checked);
			onChange(checkbox.checked ? input.value : '');
		});

		input.addEventListener('input', () => {
			if (checkbox.checked) onChange(input.value);
		});
	}

	private addNavToggle(parent: HTMLElement, rule: RegexRule): void {
		const wrap = parent.createDiv('hh-color-wrap');
		wrap.createEl('span', { text: 'Nav', cls: 'hh-color-label' });
		const chk = wrap.createEl('input');
		chk.type = 'checkbox';
		chk.checked = rule.applyToNav !== false;
		chk.classList.add('hh-color-toggle');
		chk.title = 'Apply formatting to the navigation panel';
		chk.addEventListener('change', () => {
			rule.applyToNav = chk.checked;
			this.persist();
		});
	}

	private addShadeTreeToggle(parent: HTMLElement, rule: RegexRule): HTMLElement {
		const wrap = parent.createDiv('hh-color-wrap');
		wrap.createEl('span', { text: 'Tree', cls: 'hh-color-label' });
		const chk = wrap.createEl('input');
		chk.type = 'checkbox';
		chk.checked = !!rule.shadeTree;
		chk.classList.add('hh-color-toggle');
		chk.title = 'Also shade every file and subfolder nested inside a matched folder';
		chk.addEventListener('change', () => {
			rule.shadeTree = chk.checked;
			this.persist();
		});
		return wrap;
	}

	private addTabToggle(parent: HTMLElement, rule: RegexRule | ConditionalRule | ColorCombo): void {
		const wrap = parent.createDiv('hh-color-wrap');
		wrap.createEl('span', { text: 'Tab', cls: 'hh-color-label' });
		const chk = wrap.createEl('input');
		chk.type = 'checkbox';
		chk.checked = !!rule.applyToTab;
		chk.classList.add('hh-color-toggle');
		chk.title = 'Apply formatting to open tab header';
		chk.addEventListener('change', () => {
			rule.applyToTab = chk.checked;
			this.persist();
		});
	}

	private addDeleteButton(
		parent: HTMLElement,
		ariaLabel: string,
		onDelete: () => Promise<void>,
	): void {
		const del = parent.createEl('button', { cls: 'hh-btn-delete' });
		del.textContent = '×';
		del.setAttribute('aria-label', ariaLabel);
		del.addEventListener('click', () => {
			onDelete().catch(console.error);
		});
	}

	private applyPatternValidation(input: HTMLInputElement, pattern: string, requireGroup = false) {
		if (!pattern) {
			input.classList.remove('hh-invalid');
			input.title = '';
			return;
		}
		try {
			new RegExp(pattern);
		} catch {
			input.classList.add('hh-invalid');
			input.title = 'Invalid regular expression';
			return;
		}
		// Appending "|" makes the regex match the empty string, so exec reveals
		// the capture-group count without needing a matching input.
		if (requireGroup) {
			const groups = (new RegExp(pattern + '|').exec('') as RegExpExecArray).length - 1;
			if (groups === 0) {
				input.classList.add('hh-invalid');
				input.title = 'Pattern needs a capture group around the number, e.g. Update(\\d+)';
				return;
			}
		}
		if (hasNestedQuantifier(pattern)) {
			input.classList.add('hh-invalid');
			input.title =
				'Nested quantifiers like (a+)+ can freeze Obsidian on some names; simplify the pattern.';
			return;
		}
		input.classList.remove('hh-invalid');
		input.title = '';
	}
}
