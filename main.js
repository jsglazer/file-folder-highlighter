"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => FileFolderHighlighterPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian2 = require("obsidian");

// src/settings.ts
var DEFAULT_SETTINGS = {
  colorCombos: [],
  fileColors: [],
  hierarchyEnabled: false,
  hierarchyFontColorLight: "#ffffff",
  hierarchyBgColorLight: "#2c7be5",
  hierarchyFontColorDark: "#ffffff",
  hierarchyBgColorDark: "#2c7be5",
  hierarchyShadeTree: false,
  activeFileHighlightEnabled: false,
  activeFileFontColorLight: "#ffffff",
  activeFileBgColorLight: "#e67e22",
  activeFileFontColorDark: "#ffffff",
  activeFileBgColorDark: "#e67e22",
  regexRules: [],
  yamlRules: [],
  conditionalRules: [],
  folderHighlightRules: []
};
function migrateThemedColors(entry) {
  const out = { ...entry };
  const legacyFont = out["fontColor"];
  if (typeof legacyFont === "string") {
    if (out["fontColorLight"] === void 0) out["fontColorLight"] = legacyFont;
    if (out["fontColorDark"] === void 0) out["fontColorDark"] = legacyFont;
    delete out["fontColor"];
  }
  const legacyBg = out["bgColor"];
  if (typeof legacyBg === "string") {
    if (out["bgColorLight"] === void 0) out["bgColorLight"] = legacyBg;
    if (out["bgColorDark"] === void 0) out["bgColorDark"] = legacyBg;
    delete out["bgColor"];
  }
  return out;
}
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function migrateSettings(raw) {
  const data = isObject(raw) ? { ...raw } : {};
  const arr = (v) => Array.isArray(v) ? v.filter(isObject).map((e) => ({ ...e })) : [];
  data["fileColors"] = arr(data["fileColors"]);
  for (const key of [
    "colorCombos",
    "regexRules",
    "yamlRules",
    "conditionalRules",
    "folderHighlightRules"
  ]) {
    data[key] = arr(data[key]).map(migrateThemedColors);
  }
  const legacyHierarchyFont = data["hierarchyFontColor"];
  if (typeof legacyHierarchyFont === "string") {
    if (data["hierarchyFontColorLight"] === void 0)
      data["hierarchyFontColorLight"] = legacyHierarchyFont;
    if (data["hierarchyFontColorDark"] === void 0)
      data["hierarchyFontColorDark"] = legacyHierarchyFont;
    delete data["hierarchyFontColor"];
  }
  const legacyHierarchyBg = data["hierarchyBgColor"];
  if (typeof legacyHierarchyBg === "string") {
    if (data["hierarchyBgColorLight"] === void 0)
      data["hierarchyBgColorLight"] = legacyHierarchyBg;
    if (data["hierarchyBgColorDark"] === void 0)
      data["hierarchyBgColorDark"] = legacyHierarchyBg;
    delete data["hierarchyBgColor"];
  }
  return Object.assign({}, DEFAULT_SETTINGS, data);
}
function rewritePathsOnRename(entries, oldPath, newPath) {
  const prefix = oldPath + "/";
  let changed = false;
  for (const entry of entries) {
    if (entry.path === oldPath) {
      entry.path = newPath;
      changed = true;
    } else if (entry.path.startsWith(prefix)) {
      entry.path = newPath + "/" + entry.path.slice(prefix.length);
      changed = true;
    }
  }
  return changed;
}
function removePathsOnDelete(entries, path) {
  const prefix = path + "/";
  return entries.filter((e) => e.path !== path && !e.path.startsWith(prefix));
}
function removeById(entries, id) {
  const idx = entries.findIndex((e) => e.id === id);
  if (idx < 0) return false;
  entries.splice(idx, 1);
  return true;
}
function stripExtension(path) {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  return dot > slash + 1 ? path.slice(0, dot) : path;
}

// src/engine.ts
var SAFE_COLOR = /^#[0-9a-fA-F]{3,8}$/;
var DEFAULT_REGEX_BUDGET_MS = 500;
function pickColors(t, dark) {
  const safe = (c) => typeof c === "string" && SAFE_COLOR.test(c) ? c : "";
  return {
    font: safe(dark ? t.fontColorDark : t.fontColorLight),
    bg: safe(dark ? t.bgColorDark : t.bgColorLight)
  };
}
function compileRegex(pattern) {
  if (!pattern) return null;
  try {
    return new RegExp(pattern);
  } catch (e) {
    return null;
  }
}
function hasNestedQuantifier(pattern) {
  var _a;
  const s = pattern.replace(/\\./g, "x").replace(/\[[^\]]*\]/g, "x");
  const stack = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") {
      stack.push(false);
    } else if (ch === ")") {
      const innerQuantified = (_a = stack.pop()) != null ? _a : false;
      const next = s[i + 1];
      const quantifiedGroup = next === "*" || next === "+" || next === "{";
      if (innerQuantified && quantifiedGroup) return true;
      if (stack.length && (innerQuantified || quantifiedGroup)) stack[stack.length - 1] = true;
    } else if ((ch === "*" || ch === "+" || ch === "{") && stack.length) {
      stack[stack.length - 1] = true;
    }
  }
  return false;
}
var RegexBudget = class {
  constructor(now, limitMs) {
    this.now = now;
    this.limitMs = limitMs;
    this.blown = false;
    this.start = now();
  }
  exceeded() {
    if (!this.blown && this.now() - this.start > this.limitMs) this.blown = true;
    return this.blown;
  }
};
function collectRegexMatches(rule, regex, files, folders, budget) {
  const out = { files: [], folders: [], aborted: false };
  const byPath = rule.matchTarget === "path";
  if (rule.appliesTo !== "folders") {
    for (const file of files) {
      if (budget == null ? void 0 : budget.exceeded()) return { ...out, aborted: true };
      if (regex.test(byPath ? stripExtension(file.path) : file.basename)) out.files.push(file);
    }
  }
  if (rule.appliesTo !== "files") {
    for (const folder of folders) {
      if (budget == null ? void 0 : budget.exceeded()) return { ...out, aborted: true };
      if (regex.test(byPath ? folder.path : folder.name)) out.folders.push(folder);
    }
  }
  return out;
}
function ancestorsOf(path) {
  const parts = path.split("/");
  const out = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}
function buildDescendantIndex(files, folders) {
  const idx = { folders: /* @__PURE__ */ new Map(), files: /* @__PURE__ */ new Map() };
  const add = (m, key, val) => {
    const arr = m.get(key);
    if (arr) arr.push(val);
    else m.set(key, [val]);
  };
  for (const f of folders) for (const a of ancestorsOf(f.path)) add(idx.folders, a, f.path);
  for (const f of files) for (const a of ancestorsOf(f.path)) add(idx.files, a, f.path);
  return idx;
}
function toComparable(v) {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v).trim();
  return "";
}
function frontmatterMatches(fm, key, value) {
  if (!fm || typeof fm !== "object") return false;
  const val = fm[key];
  if (val === void 0 || val === null) return false;
  const target = value.trim();
  return Array.isArray(val) ? val.some((v) => toComparable(v) === target) : toComparable(val) === target;
}
function computeStaticStyles(input) {
  var _a, _b, _c, _d, _e, _f;
  const { settings, files, folders, dark } = input;
  const now = (_a = input.now) != null ? _a : (() => performance.now());
  const budgetMs = (_b = input.regexBudgetMs) != null ? _b : DEFAULT_REGEX_BUDGET_MS;
  const index = (_c = input.index) != null ? _c : buildDescendantIndex(files, folders);
  const navFile = /* @__PURE__ */ new Map();
  const navFolder = /* @__PURE__ */ new Map();
  const tab = /* @__PURE__ */ new Map();
  const slowRules = [];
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
      for (const p of (_d = index.folders.get(folder.path)) != null ? _d : []) navFolder.set(p, style);
      for (const p of (_e = index.files.get(folder.path)) != null ? _e : []) {
        navFile.set(p, style);
        if (rule.applyToTab) tab.set(p, style);
      }
    }
  }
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
  const childrenOf = /* @__PURE__ */ new Map();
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
    const winners = [];
    let aborted = false;
    for (const folder of folders) {
      if (budget.exceeded()) {
        aborted = true;
        break;
      }
      if (!folderRe.test(folder.name)) continue;
      let best = null;
      for (const child of (_f = childrenOf.get(folder.path)) != null ? _f : []) {
        const m = fileRe.exec(child.basename);
        if ((m == null ? void 0 : m[1]) === void 0) continue;
        const value = parseFloat(m[1]);
        if (isNaN(value)) continue;
        const better = best === null || (rule.condition === "max" ? value > best.value : value < best.value);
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
    navFile.set(entry.path, style);
    navFolder.set(entry.path, style);
    if (combo.applyToTab) tab.set(entry.path, style);
  }
  return { maps: { navFile, navFolder, tab }, index, slowRules };
}
function applyDynamicTiers(base, settings, activePath, dark, index) {
  var _a, _b;
  const navFile = new Map(base.navFile);
  const navFolder = new Map(base.navFolder);
  const tab = new Map(base.tab);
  let activeFileStyled = false;
  if (settings.activeFileHighlightEnabled && activePath) {
    const style = pickColors(
      {
        fontColorLight: settings.activeFileFontColorLight,
        bgColorLight: settings.activeFileBgColorLight,
        fontColorDark: settings.activeFileFontColorDark,
        bgColorDark: settings.activeFileBgColorDark
      },
      dark
    );
    if (style.font || style.bg) {
      navFile.set(activePath, style);
      activeFileStyled = true;
    }
  }
  if (settings.hierarchyEnabled && activePath) {
    const style = pickColors(
      {
        fontColorLight: settings.hierarchyFontColorLight,
        bgColorLight: settings.hierarchyBgColorLight,
        fontColorDark: settings.hierarchyFontColorDark,
        bgColorDark: settings.hierarchyBgColorDark
      },
      dark
    );
    if (style.font || style.bg) {
      const ancestors = ancestorsOf(activePath);
      for (const p of ancestors) navFolder.set(p, style);
      if (settings.hierarchyShadeTree) {
        for (const a of ancestors) {
          for (const p of (_a = index.folders.get(a)) != null ? _a : []) navFolder.set(p, style);
          for (const p of (_b = index.files.get(a)) != null ? _b : []) {
            if (p !== activePath) navFile.set(p, style);
          }
        }
      }
      if (!activeFileStyled) navFile.set(activePath, style);
    }
  }
  return { navFile, navFolder, tab };
}

// src/settingsTab.ts
var import_obsidian = require("obsidian");
function genId() {
  var _a;
  if (typeof ((_a = window.crypto) == null ? void 0 : _a.randomUUID) === "function") {
    return window.crypto.randomUUID();
  }
  return Math.random().toString(36).substring(2, 9) + Date.now().toString(36);
}
function pickRandom(arr, n) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}
var FileFolderHighlighterSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new import_obsidian.Setting(containerEl).setName("Color combinations").setHeading();
    containerEl.createEl("p", {
      text: "Named color combinations you can assign to files and folders via right-click. Leave font or background unset to keep the Obsidian default. Each color has separate light and dark theme variants.",
      cls: "setting-item-description"
    });
    const combosEl = containerEl.createDiv("hh-list");
    this.renderCombos(combosEl);
    new import_obsidian.Setting(containerEl).addButton(
      (btn) => btn.setButtonText("Add combination").setCta().onClick(async () => {
        this.plugin.settings.colorCombos.push({
          id: genId(),
          name: "New combination",
          fontColorLight: "#ffffff",
          bgColorLight: "#4a90d9",
          fontColorDark: "#ffffff",
          bgColorDark: "#4a90d9"
        });
        await this.plugin.saveSettings();
        this.renderCombos(combosEl);
        this.plugin.updateStyles();
      })
    );
    new import_obsidian.Setting(containerEl).setName("Folder highlighting").setHeading();
    containerEl.createEl("p", {
      text: "Highlight specific folders by exact path. Same priority as colors assigned via right-click; hierarchy highlighting (below) still overrides both for the active file\u2019s own folder trail.",
      cls: "setting-item-description"
    });
    const folderHighlightsEl = containerEl.createDiv("hh-list");
    this.renderFolderHighlightRules(folderHighlightsEl);
    new import_obsidian.Setting(containerEl).addButton(
      (btn) => btn.setButtonText("Add folder rule").setCta().onClick(async () => {
        this.plugin.settings.folderHighlightRules.push({
          id: genId(),
          path: "",
          fontColorLight: "#ffffff",
          bgColorLight: "#16a085",
          fontColorDark: "#ffffff",
          bgColorDark: "#16a085"
        });
        await this.plugin.saveSettings();
        this.renderFolderHighlightRules(folderHighlightsEl);
      })
    );
    new import_obsidian.Setting(containerEl).setName("Hierarchy highlighting").setHeading();
    new import_obsidian.Setting(containerEl).setName("Enable").setDesc(
      "Highlight all ancestor folders of the currently active file. Takes precedence over every other rule, including manually assigned colors."
    ).addToggle(
      (t) => t.setValue(this.plugin.settings.hierarchyEnabled).onChange(async (v) => {
        this.plugin.settings.hierarchyEnabled = v;
        await this.plugin.saveSettings();
        this.plugin.updateStyles();
      })
    );
    new import_obsidian.Setting(containerEl).setName("Shade entire tree").setDesc(
      "Also shade every file and subfolder nested inside each ancestor folder, not just the ancestor folder itself."
    ).addToggle(
      (t) => t.setValue(this.plugin.settings.hierarchyShadeTree).onChange(async (v) => {
        this.plugin.settings.hierarchyShadeTree = v;
        await this.plugin.saveSettings();
        this.plugin.updateStyles();
      })
    );
    const hierFontRow = new import_obsidian.Setting(containerEl).setName("Font color").setDesc("Leave unset to use the Obsidian default.");
    const hierFontPair = hierFontRow.controlEl.createDiv("hh-color-pair");
    this.addColorSwatch(
      hierFontPair,
      "Light",
      this.plugin.settings.hierarchyFontColorLight,
      (v) => {
        this.plugin.settings.hierarchyFontColorLight = v;
        this.plugin.scheduleSaveAndUpdate();
      }
    );
    this.addColorSwatch(hierFontPair, "Dark", this.plugin.settings.hierarchyFontColorDark, (v) => {
      this.plugin.settings.hierarchyFontColorDark = v;
      this.plugin.scheduleSaveAndUpdate();
    });
    const hierBgRow = new import_obsidian.Setting(containerEl).setName("Background color").setDesc("Leave unset to use the Obsidian default.");
    const hierBgPair = hierBgRow.controlEl.createDiv("hh-color-pair");
    this.addColorSwatch(hierBgPair, "Light", this.plugin.settings.hierarchyBgColorLight, (v) => {
      this.plugin.settings.hierarchyBgColorLight = v;
      this.plugin.scheduleSaveAndUpdate();
    });
    this.addColorSwatch(hierBgPair, "Dark", this.plugin.settings.hierarchyBgColorDark, (v) => {
      this.plugin.settings.hierarchyBgColorDark = v;
      this.plugin.scheduleSaveAndUpdate();
    });
    new import_obsidian.Setting(containerEl).setName("Active file highlighting").setHeading();
    new import_obsidian.Setting(containerEl).setName("Enable").setDesc(
      "Highlight the currently active file with its own colors, separate from the ancestor-folder colors above. Works independently of hierarchy highlighting and takes precedence over every other rule for the active file."
    ).addToggle(
      (t) => t.setValue(this.plugin.settings.activeFileHighlightEnabled).onChange(async (v) => {
        this.plugin.settings.activeFileHighlightEnabled = v;
        await this.plugin.saveSettings();
        this.plugin.updateStyles();
      })
    );
    const activeFileFontRow = new import_obsidian.Setting(containerEl).setName("Font color").setDesc("Leave unset to use the Obsidian default.");
    const activeFileFontPair = activeFileFontRow.controlEl.createDiv("hh-color-pair");
    this.addColorSwatch(
      activeFileFontPair,
      "Light",
      this.plugin.settings.activeFileFontColorLight,
      (v) => {
        this.plugin.settings.activeFileFontColorLight = v;
        this.plugin.scheduleSaveAndUpdate();
      }
    );
    this.addColorSwatch(
      activeFileFontPair,
      "Dark",
      this.plugin.settings.activeFileFontColorDark,
      (v) => {
        this.plugin.settings.activeFileFontColorDark = v;
        this.plugin.scheduleSaveAndUpdate();
      }
    );
    const activeFileBgRow = new import_obsidian.Setting(containerEl).setName("Background color").setDesc("Leave unset to use the Obsidian default.");
    const activeFileBgPair = activeFileBgRow.controlEl.createDiv("hh-color-pair");
    this.addColorSwatch(
      activeFileBgPair,
      "Light",
      this.plugin.settings.activeFileBgColorLight,
      (v) => {
        this.plugin.settings.activeFileBgColorLight = v;
        this.plugin.scheduleSaveAndUpdate();
      }
    );
    this.addColorSwatch(
      activeFileBgPair,
      "Dark",
      this.plugin.settings.activeFileBgColorDark,
      (v) => {
        this.plugin.settings.activeFileBgColorDark = v;
        this.plugin.scheduleSaveAndUpdate();
      }
    );
    new import_obsidian.Setting(containerEl).setName("Regex highlighting rules").setHeading();
    containerEl.createEl("p", {
      text: "Apply colors to files or folders whose names match a regular expression.",
      cls: "setting-item-description"
    });
    containerEl.createEl("p", {
      text: 'Switch a rule from name to full path to test the whole vault path instead of just the name \u2014 the file extension is stripped, so the pattern "classes/.+/(.+)/\\1 notes$" matches classes/2026/bio/bio notes.md.',
      cls: "setting-item-description"
    });
    const rulesEl = containerEl.createDiv("hh-list");
    this.renderRules(rulesEl);
    new import_obsidian.Setting(containerEl).addButton(
      (btn) => btn.setButtonText("Add rule").setCta().onClick(async () => {
        this.plugin.settings.regexRules.push({
          id: genId(),
          name: "New rule",
          pattern: "",
          fontColorLight: "#ffffff",
          bgColorLight: "#e74c3c",
          fontColorDark: "#ffffff",
          bgColorDark: "#e74c3c",
          appliesTo: "both",
          matchTarget: "name"
        });
        await this.plugin.saveSettings();
        this.renderRules(rulesEl);
      })
    );
    new import_obsidian.Setting(containerEl).setName("YAML frontmatter rules").setHeading();
    containerEl.createEl("p", {
      text: "Apply colors to files whose frontmatter contains a specific key/value pair (e.g. Status: Refine). Files only \u2014 folders have no frontmatter.",
      cls: "setting-item-description"
    });
    const yamlRulesEl = containerEl.createDiv("hh-list");
    this.renderYamlRules(yamlRulesEl);
    new import_obsidian.Setting(containerEl).addButton(
      (btn) => btn.setButtonText("Add YAML rule").setCta().onClick(async () => {
        this.plugin.settings.yamlRules.push({
          id: genId(),
          name: "New rule",
          key: "",
          value: "",
          fontColorLight: "#ffffff",
          bgColorLight: "#27ae60",
          fontColorDark: "#ffffff",
          bgColorDark: "#27ae60"
        });
        await this.plugin.saveSettings();
        this.renderYamlRules(yamlRulesEl);
      })
    );
    new import_obsidian.Setting(containerEl).setName("Conditional highlighting rules").setHeading();
    containerEl.createEl("p", {
      text: "Highlight the file with the highest or lowest numeric value in folders matching a name pattern.",
      cls: "setting-item-description"
    });
    containerEl.createEl("p", {
      text: 'Example: folder pattern "^updates$", file pattern "update(\\d+)" with condition max highlights the latest update file in every updates folder.',
      cls: "setting-item-description"
    });
    const condRulesEl = containerEl.createDiv("hh-list");
    this.renderConditionalRules(condRulesEl);
    new import_obsidian.Setting(containerEl).addButton(
      (btn) => btn.setButtonText("Add conditional rule").setCta().onClick(async () => {
        this.plugin.settings.conditionalRules.push({
          id: genId(),
          name: "New rule",
          fontColorLight: "#ffffff",
          bgColorLight: "#9b59b6",
          fontColorDark: "#ffffff",
          bgColorDark: "#9b59b6",
          folderPattern: "",
          filePattern: "",
          condition: "max"
        });
        await this.plugin.saveSettings();
        this.renderConditionalRules(condRulesEl);
      })
    );
  }
  // ── Combo list ──────────────────────────────────────────────────────────────
  renderCombos(container) {
    container.empty();
    if (this.plugin.settings.colorCombos.length === 0) {
      container.createEl("p", {
        text: "No combinations defined.",
        cls: "setting-item-description hh-empty"
      });
      return;
    }
    this.plugin.settings.colorCombos.forEach((combo) => {
      const row = container.createDiv("hh-row");
      const previewLight = createSpan({ cls: "hh-preview", text: combo.name || "Light" });
      previewLight.setCssStyles({
        color: combo.fontColorLight || "",
        backgroundColor: combo.bgColorLight || ""
      });
      const previewDark = createSpan({ cls: "hh-preview", text: combo.name || "Dark" });
      previewDark.setCssStyles({
        color: combo.fontColorDark || "",
        backgroundColor: combo.bgColorDark || ""
      });
      const nameInput = row.createEl("input", {
        cls: "hh-input hh-name-input",
        placeholder: "Name"
      });
      nameInput.type = "text";
      nameInput.value = combo.name;
      nameInput.addEventListener("input", () => {
        combo.name = nameInput.value;
        previewLight.textContent = combo.name || "Light";
        previewDark.textContent = combo.name || "Dark";
        this.plugin.scheduleSaveAndUpdate();
      });
      this.addThemedColorInput(
        row,
        "Font",
        combo,
        "font",
        (v) => {
          combo.fontColorLight = v;
          previewLight.setCssStyles({ color: v });
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          combo.fontColorDark = v;
          previewDark.setCssStyles({ color: v });
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addThemedColorInput(
        row,
        "BG",
        combo,
        "bg",
        (v) => {
          combo.bgColorLight = v;
          previewLight.setCssStyles({ backgroundColor: v });
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          combo.bgColorDark = v;
          previewDark.setCssStyles({ backgroundColor: v });
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addTabToggle(row, combo);
      row.appendChild(previewLight);
      row.appendChild(previewDark);
      this.addDeleteButton(row, "Delete combination", async () => {
        if (!removeById(this.plugin.settings.colorCombos, combo.id)) return;
        this.plugin.settings.fileColors = this.plugin.settings.fileColors.filter(
          (e) => e.comboId !== combo.id
        );
        await this.plugin.saveSettings();
        this.renderCombos(container);
        this.plugin.updateStyles();
      });
    });
  }
  // ── Regex rule list ─────────────────────────────────────────────────────────
  renderRules(container) {
    container.empty();
    if (this.plugin.settings.regexRules.length === 0) {
      container.createEl("p", {
        text: "No rules defined.",
        cls: "setting-item-description hh-empty"
      });
      return;
    }
    this.plugin.settings.regexRules.forEach((rule) => {
      var _a;
      const group = container.createDiv("hh-rule-group");
      const row = group.createDiv("hh-row");
      const nameInput = row.createEl("input", {
        cls: "hh-input hh-name-input",
        placeholder: "Rule name"
      });
      nameInput.type = "text";
      nameInput.value = rule.name;
      nameInput.addEventListener("input", () => {
        rule.name = nameInput.value;
        this.plugin.scheduleSaveAndUpdate();
      });
      const examplesEl = group.createDiv("hh-examples");
      const refreshExamples = () => this.renderRegexExamples(examplesEl, rule);
      refreshExamples();
      const refreshExamplesSoon = (0, import_obsidian.debounce)(refreshExamples, 300, true);
      const patternInput = row.createEl("input", {
        cls: "hh-input hh-pattern-input",
        placeholder: "Regex pattern"
      });
      patternInput.type = "text";
      patternInput.value = rule.pattern;
      this.applyPatternValidation(patternInput, rule.pattern);
      patternInput.addEventListener("input", () => {
        rule.pattern = patternInput.value;
        this.applyPatternValidation(patternInput, rule.pattern);
        this.plugin.scheduleSaveAndUpdate();
        refreshExamplesSoon();
      });
      const select = row.createEl("select", { cls: "hh-select" });
      for (const [val, label] of [
        ["files", "Files"],
        ["folders", "Folders"],
        ["both", "Files & Folders"]
      ]) {
        const opt = select.createEl("option");
        opt.value = val;
        opt.textContent = label;
      }
      select.value = rule.appliesTo;
      select.addEventListener("change", () => {
        rule.appliesTo = select.value;
        this.persist();
        refreshExamples();
        updateShadeTreeVisibility();
      });
      const targetSelect = row.createEl("select", { cls: "hh-select" });
      for (const [val, label] of [
        ["name", "Name"],
        ["path", "Full path"]
      ]) {
        const opt = targetSelect.createEl("option");
        opt.value = val;
        opt.textContent = label;
      }
      targetSelect.value = (_a = rule.matchTarget) != null ? _a : "name";
      targetSelect.title = "Test the pattern against the file basename or folder name, or against the whole vault path with the file extension stripped.";
      targetSelect.addEventListener("change", () => {
        rule.matchTarget = targetSelect.value;
        this.persist();
        refreshExamples();
      });
      this.addThemedColorInput(
        row,
        "Font",
        rule,
        "font",
        (v) => {
          rule.fontColorLight = v;
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          rule.fontColorDark = v;
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addThemedColorInput(
        row,
        "BG",
        rule,
        "bg",
        (v) => {
          rule.bgColorLight = v;
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          rule.bgColorDark = v;
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addNavToggle(row, rule);
      this.addTabToggle(row, rule);
      const shadeTreeWrap = this.addShadeTreeToggle(row, rule);
      const updateShadeTreeVisibility = () => {
        shadeTreeWrap.toggleClass("hh-hidden", rule.appliesTo === "files");
      };
      updateShadeTreeVisibility();
      this.addDeleteButton(row, "Delete rule", async () => {
        if (!removeById(this.plugin.settings.regexRules, rule.id)) return;
        await this.plugin.saveSettings();
        this.renderRules(container);
        this.plugin.updateStyles();
      });
    });
  }
  /** Shows up to 3 random vault paths currently matching a regex rule, below its name. */
  renderRegexExamples(container, rule) {
    container.empty();
    if (!rule.pattern) return;
    const regex = compileRegex(rule.pattern);
    if (!regex) return;
    const files = this.app.vault.getFiles().map((f) => {
      var _a, _b;
      return { path: f.path, basename: f.basename, parent: (_b = (_a = f.parent) == null ? void 0 : _a.path) != null ? _b : "" };
    });
    const folders = this.plugin.getAllFolders().map((f) => ({ path: f.path, name: f.name }));
    const budget = new RegexBudget(() => performance.now(), 500);
    const m = collectRegexMatches(rule, regex, files, folders, budget);
    if (m.aborted) {
      container.createEl("p", {
        text: "Pattern is too slow to evaluate; it will be skipped.",
        cls: "setting-item-description hh-empty"
      });
      return;
    }
    const candidates = [...m.files.map((f) => f.path), ...m.folders.map((f) => f.path + "/")];
    if (candidates.length === 0) return;
    const sample = pickRandom(candidates, 3);
    container.createEl("p", {
      text: `Matches: ${sample.join(", ")}`,
      cls: "setting-item-description hh-empty"
    });
  }
  // ── YAML rule list ───────────────────────────────────────────────────────────
  renderYamlRules(container) {
    container.empty();
    if (this.plugin.settings.yamlRules.length === 0) {
      container.createEl("p", {
        text: "No YAML rules defined.",
        cls: "setting-item-description hh-empty"
      });
      return;
    }
    this.plugin.settings.yamlRules.forEach((rule) => {
      const row = container.createDiv("hh-row");
      const nameInput = row.createEl("input", {
        cls: "hh-input hh-name-input",
        placeholder: "Rule name"
      });
      nameInput.type = "text";
      nameInput.value = rule.name;
      nameInput.addEventListener("input", () => {
        rule.name = nameInput.value;
        this.plugin.scheduleSaveAndUpdate();
      });
      const keyInput = row.createEl("input", { cls: "hh-input hh-key-input", placeholder: "Key" });
      keyInput.type = "text";
      keyInput.value = rule.key;
      keyInput.addEventListener("input", () => {
        rule.key = keyInput.value.trim();
        this.plugin.scheduleSaveAndUpdate();
      });
      const sep = row.createEl("span", { text: ":", cls: "hh-yaml-sep" });
      sep.setAttribute("aria-hidden", "true");
      const valueInput = row.createEl("input", {
        cls: "hh-input hh-value-input",
        placeholder: "Value"
      });
      valueInput.type = "text";
      valueInput.value = rule.value;
      valueInput.addEventListener("input", () => {
        rule.value = valueInput.value;
        this.plugin.scheduleSaveAndUpdate();
      });
      this.addThemedColorInput(
        row,
        "Font",
        rule,
        "font",
        (v) => {
          rule.fontColorLight = v;
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          rule.fontColorDark = v;
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addThemedColorInput(
        row,
        "BG",
        rule,
        "bg",
        (v) => {
          rule.bgColorLight = v;
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          rule.bgColorDark = v;
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addDeleteButton(row, "Delete rule", async () => {
        if (!removeById(this.plugin.settings.yamlRules, rule.id)) return;
        await this.plugin.saveSettings();
        this.renderYamlRules(container);
        this.plugin.updateStyles();
      });
    });
  }
  // ── Conditional rule list ────────────────────────────────────────────────────
  renderConditionalRules(container) {
    container.empty();
    if (this.plugin.settings.conditionalRules.length === 0) {
      container.createEl("p", {
        text: "No conditional rules defined.",
        cls: "setting-item-description hh-empty"
      });
      return;
    }
    this.plugin.settings.conditionalRules.forEach((rule) => {
      const group = container.createDiv("hh-cond-group");
      const row1 = group.createDiv("hh-row hh-cond-header");
      const nameInput = row1.createEl("input", {
        cls: "hh-input hh-name-input",
        placeholder: "Rule name"
      });
      nameInput.type = "text";
      nameInput.value = rule.name;
      nameInput.addEventListener("input", () => {
        rule.name = nameInput.value;
        this.plugin.scheduleSaveAndUpdate();
      });
      this.addDeleteButton(row1, "Delete rule", async () => {
        if (!removeById(this.plugin.settings.conditionalRules, rule.id)) return;
        await this.plugin.saveSettings();
        this.renderConditionalRules(container);
        this.plugin.updateStyles();
      });
      const row2 = group.createDiv("hh-row");
      const folderInput = row2.createEl("input", {
        cls: "hh-input hh-pattern-input",
        placeholder: "Folder name regex"
      });
      folderInput.type = "text";
      folderInput.value = rule.folderPattern;
      this.applyPatternValidation(folderInput, rule.folderPattern);
      folderInput.addEventListener("input", () => {
        rule.folderPattern = folderInput.value;
        this.applyPatternValidation(folderInput, rule.folderPattern);
        this.plugin.scheduleSaveAndUpdate();
      });
      const fileInput = row2.createEl("input", {
        cls: "hh-input hh-pattern-input",
        placeholder: "File name regex (capture group = number)"
      });
      fileInput.type = "text";
      fileInput.value = rule.filePattern;
      this.applyPatternValidation(fileInput, rule.filePattern, true);
      fileInput.addEventListener("input", () => {
        rule.filePattern = fileInput.value;
        this.applyPatternValidation(fileInput, rule.filePattern, true);
        this.plugin.scheduleSaveAndUpdate();
      });
      const condSelect = row2.createEl("select", { cls: "hh-select hh-cond-select" });
      for (const [val, label] of [
        ["max", "Max"],
        ["min", "Min"]
      ]) {
        const opt = condSelect.createEl("option");
        opt.value = val;
        opt.textContent = label;
      }
      condSelect.value = rule.condition;
      condSelect.addEventListener("change", () => {
        rule.condition = condSelect.value;
        this.persist();
      });
      this.addThemedColorInput(
        row2,
        "Font",
        rule,
        "font",
        (v) => {
          rule.fontColorLight = v;
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          rule.fontColorDark = v;
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addThemedColorInput(
        row2,
        "BG",
        rule,
        "bg",
        (v) => {
          rule.bgColorLight = v;
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          rule.bgColorDark = v;
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addTabToggle(row2, rule);
    });
  }
  // ── Folder highlight rule list ───────────────────────────────────────────────
  renderFolderHighlightRules(container) {
    container.empty();
    if (this.plugin.settings.folderHighlightRules.length === 0) {
      container.createEl("p", {
        text: "No folder rules defined.",
        cls: "setting-item-description hh-empty"
      });
      return;
    }
    const folderPaths = this.plugin.getAllFolders().map((f) => f.path);
    this.plugin.settings.folderHighlightRules.forEach((rule) => {
      const row = container.createDiv("hh-row");
      const listId = `hh-folder-list-${rule.id}`;
      const datalist = row.createEl("datalist");
      datalist.id = listId;
      for (const p of folderPaths) {
        datalist.createEl("option", { value: p });
      }
      const pathInput = row.createEl("input", {
        cls: "hh-input hh-pattern-input",
        placeholder: "Folder path"
      });
      pathInput.type = "text";
      pathInput.value = rule.path;
      pathInput.setAttribute("list", listId);
      pathInput.addEventListener("input", () => {
        rule.path = pathInput.value.trim();
        this.plugin.scheduleSaveAndUpdate();
      });
      this.addThemedColorInput(
        row,
        "Font",
        rule,
        "font",
        (v) => {
          rule.fontColorLight = v;
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          rule.fontColorDark = v;
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addThemedColorInput(
        row,
        "BG",
        rule,
        "bg",
        (v) => {
          rule.bgColorLight = v;
          this.plugin.scheduleSaveAndUpdate();
        },
        (v) => {
          rule.bgColorDark = v;
          this.plugin.scheduleSaveAndUpdate();
        }
      );
      this.addDeleteButton(row, "Delete folder rule", async () => {
        if (!removeById(this.plugin.settings.folderHighlightRules, rule.id)) return;
        await this.plugin.saveSettings();
        this.renderFolderHighlightRules(container);
        this.plugin.updateStyles();
      });
    });
  }
  // ── Helpers ─────────────────────────────────────────────────────────────────
  /** Immediate save + refresh for discrete changes (selects, checkboxes). */
  persist() {
    this.plugin.updateStyles();
    this.plugin.saveSettings().catch((e) => console.error(e));
  }
  /** Renders a Font/BG label with a Light (☀) + Dark (🌙) color swatch pair beneath it. */
  addThemedColorInput(parent, label, entry, prefix, onLightChange, onDarkChange) {
    const wrap = parent.createDiv("hh-color-wrap");
    if (label) wrap.createEl("span", { text: label, cls: "hh-color-label" });
    const pair = wrap.createDiv("hh-color-pair");
    const lightKey = prefix === "font" ? "fontColorLight" : "bgColorLight";
    const darkKey = prefix === "font" ? "fontColorDark" : "bgColorDark";
    this.addColorSwatch(pair, "Light", entry[lightKey], onLightChange);
    this.addColorSwatch(pair, "Dark", entry[darkKey], onDarkChange);
  }
  addColorSwatch(parent, subLabel, value, onChange) {
    const slot = parent.createDiv("hh-color-slot");
    slot.createEl("span", { text: subLabel, cls: "hh-color-sublabel" });
    const isSet = value !== "";
    const checkbox = slot.createEl("input");
    checkbox.type = "checkbox";
    checkbox.checked = isSet;
    checkbox.classList.add("hh-color-toggle");
    checkbox.title = "Use custom color";
    const input = slot.createEl("input", { cls: "hh-color-input" });
    input.type = "color";
    input.value = isSet ? value : "#ffffff";
    input.toggleClass("hh-hidden", !isSet);
    checkbox.addEventListener("change", () => {
      input.toggleClass("hh-hidden", !checkbox.checked);
      onChange(checkbox.checked ? input.value : "");
    });
    input.addEventListener("input", () => {
      if (checkbox.checked) onChange(input.value);
    });
  }
  addNavToggle(parent, rule) {
    const wrap = parent.createDiv("hh-color-wrap");
    wrap.createEl("span", { text: "Nav", cls: "hh-color-label" });
    const chk = wrap.createEl("input");
    chk.type = "checkbox";
    chk.checked = rule.applyToNav !== false;
    chk.classList.add("hh-color-toggle");
    chk.title = "Apply formatting to the navigation panel";
    chk.addEventListener("change", () => {
      rule.applyToNav = chk.checked;
      this.persist();
    });
  }
  addShadeTreeToggle(parent, rule) {
    const wrap = parent.createDiv("hh-color-wrap");
    wrap.createEl("span", { text: "Tree", cls: "hh-color-label" });
    const chk = wrap.createEl("input");
    chk.type = "checkbox";
    chk.checked = !!rule.shadeTree;
    chk.classList.add("hh-color-toggle");
    chk.title = "Also shade every file and subfolder nested inside a matched folder";
    chk.addEventListener("change", () => {
      rule.shadeTree = chk.checked;
      this.persist();
    });
    return wrap;
  }
  addTabToggle(parent, rule) {
    const wrap = parent.createDiv("hh-color-wrap");
    wrap.createEl("span", { text: "Tab", cls: "hh-color-label" });
    const chk = wrap.createEl("input");
    chk.type = "checkbox";
    chk.checked = !!rule.applyToTab;
    chk.classList.add("hh-color-toggle");
    chk.title = "Apply formatting to open tab header";
    chk.addEventListener("change", () => {
      rule.applyToTab = chk.checked;
      this.persist();
    });
  }
  addDeleteButton(parent, ariaLabel, onDelete) {
    const del = parent.createEl("button", { cls: "hh-btn-delete" });
    del.textContent = "\xD7";
    del.setAttribute("aria-label", ariaLabel);
    del.addEventListener("click", () => {
      onDelete().catch(console.error);
    });
  }
  applyPatternValidation(input, pattern, requireGroup = false) {
    if (!pattern) {
      input.classList.remove("hh-invalid");
      input.title = "";
      return;
    }
    try {
      new RegExp(pattern);
    } catch (e) {
      input.classList.add("hh-invalid");
      input.title = "Invalid regular expression";
      return;
    }
    if (requireGroup) {
      const groups = new RegExp(pattern + "|").exec("").length - 1;
      if (groups === 0) {
        input.classList.add("hh-invalid");
        input.title = "Pattern needs a capture group around the number, e.g. Update(\\d+)";
        return;
      }
    }
    if (hasNestedQuantifier(pattern)) {
      input.classList.add("hh-invalid");
      input.title = "Nested quantifiers like (a+)+ can freeze Obsidian on some names; simplify the pattern.";
      return;
    }
    input.classList.remove("hh-invalid");
    input.title = "";
  }
};

// src/timers.ts
var TimerRegistry = class {
  constructor(setTimer = (fn, ms) => window.setTimeout(fn, ms), clearTimer = (id) => window.clearTimeout(id)) {
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.ids = /* @__PURE__ */ new Set();
    this.disposed = false;
  }
  schedule(fn, ms) {
    if (this.disposed) return;
    const id = this.setTimer(() => {
      this.ids.delete(id);
      if (!this.disposed) fn();
    }, ms);
    this.ids.add(id);
  }
  get pending() {
    return this.ids.size;
  }
  get isDisposed() {
    return this.disposed;
  }
  dispose() {
    this.disposed = true;
    for (const id of this.ids) this.clearTimer(id);
    this.ids.clear();
  }
};

// src/main.ts
var FileFolderHighlighterPlugin = class extends import_obsidian2.Plugin {
  constructor() {
    super(...arguments);
    this.currentActiveFilePath = "";
    // Path → style maps computed by updateStyles(); applyStyles() reads them so
    // re-applying after a DOM rebuild never has to re-evaluate the rules.
    this.navFileStyles = /* @__PURE__ */ new Map();
    this.navFolderStyles = /* @__PURE__ */ new Map();
    this.tabStyleMap = /* @__PURE__ */ new Map();
    // Elements we've applied inline styles to, tracked so teardown is exact and
    // works across popout windows without scanning any document.
    this.styledEls = /* @__PURE__ */ new Set();
    this.explorerObserver = null;
    this.observedContainers = /* @__PURE__ */ new Set();
    // Tiers 1–4 (rules × vault) cached between rule/vault/theme changes so a
    // leaf change only re-runs the active-file and hierarchy tiers.
    this.staticCache = null;
    this.warnedSlowRules = /* @__PURE__ */ new Set();
    // Deferred re-apply timers, cleared on unload so none fires on a dead plugin.
    this.timers = new TimerRegistry();
    this.debouncedUpdate = (0, import_obsidian2.debounce)(() => this.updateStyles(), 250, true);
    // Re-apply (no rule re-evaluation) when the file-explorer DOM changes.
    this.debouncedApply = (0, import_obsidian2.debounce)(() => this.applyStyles(), 50, true);
    // Leaf changes only affect the active-file and hierarchy tiers.
    this.debouncedDynamic = (0, import_obsidian2.debounce)(() => this.refreshDynamic(), 250, true);
    /** Debounced save + refresh for rapid-fire settings inputs (typing, color drag). */
    this.scheduleSaveAndUpdate = (0, import_obsidian2.debounce)(
      () => {
        this.saveSettings().catch(console.error);
        this.updateStyles();
      },
      250,
      true
    );
  }
  async onload() {
    await this.loadSettings();
    this.addSettingTab(new FileFolderHighlighterSettingTab(this.app, this));
    this.addCommand({
      id: "toggle-hierarchy-highlighting",
      name: "Toggle hierarchy highlighting",
      callback: async () => {
        this.settings.hierarchyEnabled = !this.settings.hierarchyEnabled;
        await this.saveSettings();
        this.updateStyles();
        new import_obsidian2.Notice(
          `Hierarchy highlighting ${this.settings.hierarchyEnabled ? "enabled" : "disabled"}`
        );
      }
    });
    this.addCommand({
      id: "toggle-active-file-highlighting",
      name: "Toggle active file highlighting",
      callback: async () => {
        this.settings.activeFileHighlightEnabled = !this.settings.activeFileHighlightEnabled;
        await this.saveSettings();
        this.updateStyles();
        new import_obsidian2.Notice(
          `Active file highlighting ${this.settings.activeFileHighlightEnabled ? "enabled" : "disabled"}`
        );
      }
    });
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        this.buildColorMenu(menu, file);
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.updateHierarchy();
        this.applyStyles();
        this.timers.schedule(() => this.applyStyles(), 100);
      })
    );
    this.registerEvent(
      this.app.vault.on("create", () => {
        this.debouncedUpdate();
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", async (file, oldPath) => {
        const a = rewritePathsOnRename(this.settings.fileColors, oldPath, file.path);
        const b = rewritePathsOnRename(this.settings.folderHighlightRules, oldPath, file.path);
        if (a || b) await this.saveSettings();
        this.debouncedUpdate();
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", async (file) => {
        const s = this.settings;
        const before = s.fileColors.length + s.folderHighlightRules.length;
        s.fileColors = removePathsOnDelete(s.fileColors, file.path);
        s.folderHighlightRules = removePathsOnDelete(s.folderHighlightRules, file.path);
        if (s.fileColors.length + s.folderHighlightRules.length !== before) {
          await this.saveSettings();
        }
        this.debouncedUpdate();
      })
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", () => {
        if (this.settings.yamlRules.length === 0) return;
        this.debouncedUpdate();
      })
    );
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.setupExplorerObserver();
        this.applyStyles();
        this.timers.schedule(() => {
          this.setupExplorerObserver();
          this.applyStyles();
        }, 100);
      })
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
    this.registerDomEvent(window, "focus", () => {
      this.applyStyles();
    });
    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        this.updateStyles();
      })
    );
  }
  onunload() {
    var _a;
    this.timers.dispose();
    this.debouncedUpdate.cancel();
    this.debouncedDynamic.cancel();
    this.debouncedApply.cancel();
    this.scheduleSaveAndUpdate.cancel();
    (_a = this.explorerObserver) == null ? void 0 : _a.disconnect();
    this.explorerObserver = null;
    this.clearAppliedStyles();
    void this.saveSettings();
  }
  async loadSettings() {
    this.settings = migrateSettings(await this.loadData());
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  buildColorMenu(menu, file) {
    const hasColor = this.settings.fileColors.some((e) => e.path === file.path);
    if (this.settings.colorCombos.length === 0 && !hasColor) return;
    const proto = import_obsidian2.MenuItem.prototype;
    const hasSubmenu = typeof proto.setSubmenu === "function";
    if (!hasSubmenu) {
      this.settings.colorCombos.forEach((combo) => {
        menu.addItem((item) => {
          item.setTitle(`Color: ${combo.name || "Unnamed"}`).setSection("ffh-colors").onClick(async () => {
            await this.setFileColor(file.path, combo.id);
          });
        });
      });
      if (hasColor) {
        menu.addItem((item) => {
          item.setTitle("Clear color").setIcon("x-circle").setSection("ffh-colors").onClick(async () => {
            await this.clearFileColor(file.path);
          });
        });
      }
      return;
    }
    menu.addItem((item) => {
      item.setTitle("File/folder color options").setSection("ffh-colors");
      const submenu = item.setSubmenu();
      this.settings.colorCombos.forEach((combo) => {
        submenu.addItem((subItem) => {
          const title = createFragment((frag) => {
            const span = frag.createSpan({ text: combo.name || "Unnamed" });
            const { font, bg } = this.pickColors(combo);
            if (font || bg) {
              span.addClass("ffh-menu-swatch");
              span.setCssProps({
                ...font ? { "--ffh-swatch-font": font } : {},
                ...bg ? { "--ffh-swatch-bg": bg } : {}
              });
            }
          });
          subItem.setTitle(title).onClick(async () => {
            await this.setFileColor(file.path, combo.id);
          });
        });
      });
      if (hasColor) {
        submenu.addItem((subItem) => {
          subItem.setTitle("Clear color").setIcon("x-circle").onClick(async () => {
            await this.clearFileColor(file.path);
          });
        });
      }
    });
  }
  async setFileColor(path, comboId) {
    const idx = this.settings.fileColors.findIndex((e) => e.path === path);
    if (idx >= 0) {
      this.settings.fileColors[idx].comboId = comboId;
    } else {
      this.settings.fileColors.push({ path, comboId });
    }
    await this.saveSettings();
    this.updateStyles();
  }
  async clearFileColor(path) {
    this.settings.fileColors = this.settings.fileColors.filter((e) => e.path !== path);
    await this.saveSettings();
    this.updateStyles();
  }
  updateHierarchy() {
    var _a, _b;
    this.currentActiveFilePath = (_b = (_a = this.app.workspace.getActiveFile()) == null ? void 0 : _a.path) != null ? _b : "";
    if (this.settings.hierarchyEnabled || this.settings.activeFileHighlightEnabled) {
      this.debouncedDynamic();
    }
  }
  isDarkTheme() {
    return activeDocument.body.classList.contains("theme-dark");
  }
  /** Resolves a rule's Light/Dark pair down to the colors active for the current theme. */
  pickColors(t) {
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
    const files = tfiles.map((f) => {
      var _a, _b;
      return {
        path: f.path,
        basename: f.basename,
        parent: (_b = (_a = f.parent) == null ? void 0 : _a.path) != null ? _b : ""
      };
    });
    const folders = this.getAllFolders().map((f) => ({
      path: f.path,
      name: f.name
    }));
    const dark = this.isDarkTheme();
    const res = computeStaticStyles({
      settings: this.settings,
      files,
      folders,
      dark,
      getFrontmatter: (path) => {
        var _a;
        const file = byPath.get(path);
        return file ? (_a = this.app.metadataCache.getFileCache(file)) == null ? void 0 : _a.frontmatter : void 0;
      }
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
  refreshDynamic() {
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
      cache.index
    );
    this.navFileStyles = maps.navFile;
    this.navFolderStyles = maps.navFolder;
    this.tabStyleMap = maps.tab;
    this.applyStyles();
  }
  /** Warns once per rule whose pattern was abandoned for exceeding the regex time budget. */
  reportSlowRules(ids) {
    var _a;
    for (const id of ids) {
      if (this.warnedSlowRules.has(id)) continue;
      this.warnedSlowRules.add(id);
      const rule = (_a = this.settings.regexRules.find((r) => r.id === id)) != null ? _a : this.settings.conditionalRules.find((r) => r.id === id);
      const name = (rule == null ? void 0 : rule.name) || "Unnamed";
      console.warn(`[file-folder-highlighter] Rule "${name}" skipped: pattern too slow`);
      new import_obsidian2.Notice(
        `File/Folder Highlighter: rule "${name}" was skipped because its pattern is too slow. Simplify nested quantifiers like (a+)+.`
      );
    }
  }
  getFileExplorerContainers() {
    return this.app.workspace.getLeavesOfType("file-explorer").map((l) => l.view.containerEl);
  }
  setupExplorerObserver() {
    var _a;
    const containers = this.getFileExplorerContainers();
    const currentSet = new Set(containers);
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
    (_a = this.explorerObserver) == null ? void 0 : _a.disconnect();
    this.observedContainers = currentSet;
    if (containers.length === 0) {
      this.explorerObserver = null;
      return;
    }
    this.explorerObserver = new MutationObserver(() => this.debouncedApply());
    for (const c of containers) {
      this.explorerObserver.observe(c, { childList: true, subtree: true });
    }
  }
  applyStyles() {
    if (this.timers.isDisposed) return;
    this.setupExplorerObserver();
    this.clearAppliedStyles();
    this.applyNavStyles();
    this.applyTabStyles();
  }
  applyTo(el, style) {
    if (style.font) el.style.setProperty("color", style.font, "important");
    if (style.bg) el.style.setProperty("background-color", style.bg, "important");
    el.addClass("ffh-styled");
    this.styledEls.add(el);
  }
  clearAppliedStyles() {
    for (const el of this.styledEls) {
      el.style.removeProperty("color");
      el.style.removeProperty("background-color");
      el.removeClass("ffh-styled");
    }
    this.styledEls.clear();
  }
  applyNavStyles() {
    if (this.navFileStyles.size === 0 && this.navFolderStyles.size === 0) return;
    for (const container of this.getFileExplorerContainers()) {
      container.querySelectorAll(".nav-file-title").forEach((el) => {
        const path = el.getAttribute("data-path");
        if (!path) return;
        const style = this.navFileStyles.get(path);
        if (style) this.applyTo(el, style);
      });
      container.querySelectorAll(".nav-folder-title").forEach((el) => {
        const path = el.getAttribute("data-path");
        if (!path) return;
        const style = this.navFolderStyles.get(path);
        if (style) this.applyTo(el, style);
      });
    }
  }
  applyTabStyles() {
    if (this.tabStyleMap.size === 0) return;
    this.app.workspace.iterateAllLeaves((leaf) => {
      var _a;
      const file = leaf.view.file;
      if (!file) return;
      const style = this.tabStyleMap.get(file.path);
      if (!style) return;
      const tl = leaf;
      const target = (_a = tl.tabHeaderInnerTitleEl) != null ? _a : tl.tabHeaderEl;
      if (!target) return;
      this.applyTo(target, style);
    });
  }
  getAllFolders() {
    return this.app.vault.getAllLoadedFiles().filter((f) => f instanceof import_obsidian2.TFolder && f.path !== "/" && f.path !== "");
  }
};
