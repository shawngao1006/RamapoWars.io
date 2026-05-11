import type { TemplateResult } from "lit";
import { html, LitElement, render } from "lit";
import { customElement, query, state } from "lit/decorators.js";
import { UserMeResponse } from "../core/ApiSchemas";
import { ColorPalette, Cosmetics, Pattern } from "../core/schemas/cosmetic";
import { UserSettings } from "../core/game/UserSettings";
import { PlayerPattern } from "../core/schemas";
import "./components/Difficulties";
import "./components/PatternButton";
import { renderPatternPreview } from "./components/PatternButton";
import {
  fetchCosmetics,
  patternRelationship,
} from "./Cosmetics";
import { translateText } from "./Utils";
import { AdProvider } from "./AdProvider";

@customElement("territory-patterns-modal")
export class TerritoryPatternsModal extends LitElement {
  @query("o-modal") private readonly modalEl!: HTMLElement & {
    open: () => void;
    close: () => void;
  };

  public previewButton: HTMLElement | null = null;

  @state() private selectedPattern: PlayerPattern | null;
  @state() private selectedColor: string | null = null;

  @state() private activeTab: "patterns" | "colors" = "patterns";

  private cosmetics: Cosmetics | null = null;

  private readonly userSettings: UserSettings = new UserSettings();

  private isActive = false;

  private affiliateCode: string | null = null;

  private userMeResponse: UserMeResponse | null = null;

  constructor() {
    super();
  }

  async onUserMe(userMeResponse: UserMeResponse | null) {
    this.userMeResponse = userMeResponse;
    this.cosmetics = await fetchCosmetics();

    this.selectedPattern =
      this.cosmetics !== null
        ? this.userSettings.getSelectedPattern(this.cosmetics)
        : null;
    this.selectedColor = this.userSettings.getSelectedColor() ?? null;

    this.refresh();
  }

  createRenderRoot() {
    return this;
  }

  private renderTabNavigation(): TemplateResult {
    return html`
      <div class="flex border-b border-gray-600 mb-4 justify-center">
        <button
          class="px-4 py-2 text-sm font-medium transition-colors duration-200 ${this
            .activeTab === "patterns"
            ? "text-blue-400 border-b-2 border-blue-400 bg-blue-400/10"
            : "text-gray-400 hover:text-white"}"
          @click=${() => (this.activeTab = "patterns")}
        >
          ${translateText("territory_patterns.title")}
        </button>
        <button
          class="px-4 py-2 text-sm font-medium transition-colors duration-200 ${this
            .activeTab === "colors"
            ? "text-blue-400 border-b-2 border-blue-400 bg-blue-400/10"
            : "text-gray-400 hover:text-white"}"
          @click=${() => (this.activeTab = "colors")}
        >
          ${translateText("territory_patterns.colors")}
        </button>
      </div>
    `;
  }

  private renderCurrentSelectionBar(): TemplateResult {
    const hasPattern = this.selectedPattern !== null;
    const hasColor = this.selectedColor !== null;
    if (!hasPattern && !hasColor) return html``;

    return html`
      <div
        class="flex items-center justify-center gap-3 px-3 py-2 mb-3 rounded-lg border border-white/10 text-xs text-gray-300"
        style="background: rgba(255,255,255,0.05);"
      >
        <span class="text-gray-400">Current combo:</span>
        <div
          class="w-8 h-8 rounded overflow-hidden border border-white/20 flex-shrink-0 flex items-center justify-center"
          style="background: #fff;"
        >
          ${hasPattern
            ? renderPatternPreview(this.selectedPattern, 32, 32)
            : html`<span class="text-gray-400" style="font-size:10px;">none</span>`}
        </div>
        <span class="text-gray-400">+</span>
        ${hasColor
          ? html`<div
              class="w-8 h-8 rounded border border-white/20 flex-shrink-0"
              style="background: ${this.selectedColor};"
            ></div>`
          : html`<span class="text-gray-500" style="font-size:10px;">no color</span>`}
        ${hasPattern && hasColor
          ? html`<button
              class="ml-1 text-gray-500 hover:text-red-400 text-xs transition-colors"
              title="Clear color"
              @click=${() => this.clearColor()}
            >
              ✕
            </button>`
          : null}
      </div>
    `;
  }

  private clearColor() {
    this.selectedColor = null;
    this.userSettings.setSelectedColor(undefined);
    void this.updatePreviewButton();
  }

  private renderPatternGrid(): TemplateResult {
    const buttons: TemplateResult[] = [];
    for (const pattern of Object.values(this.cosmetics?.patterns ?? {})) {
      const colorPalettes = [...(pattern.colorPalettes ?? []), null];
      for (const colorPalette of colorPalettes) {
        const rel = patternRelationship(
          pattern,
          colorPalette,
          this.userMeResponse,
          this.affiliateCode,
        );
        if (rel === "blocked") {
          continue;
        }
        buttons.push(html`
          <pattern-button
            .pattern=${pattern}
            .colorPalette=${this.cosmetics?.colorPalettes?.[
              colorPalette?.name ?? ""
            ] ?? null}
            .requiresPurchase=${rel === "purchasable"}
            .selectedColor=${this.selectedColor}
            .onSelect=${(p: PlayerPattern | null) => this.selectPattern(p)}
            .onPurchase=${(p: Pattern, colorPalette: ColorPalette | null) => {}}
          ></pattern-button>
        `);
      }
    }

    return html`
      <div
        class="flex flex-wrap gap-4 p-2"
        style="justify-content: center; align-items: flex-start;"
      >
        ${this.affiliateCode === null
          ? html`
              <pattern-button
                .pattern=${null}
                .onSelect=${(p: Pattern | null) => this.selectPattern(null)}
              ></pattern-button>
            `
          : html``}
        ${buttons}
      </div>
    `;
  }

  private renderColorSwatchGrid(): TemplateResult {
    const hexCodes = [
      "#ff0000",
      "#cc0000",
      "#8b0000",
      "#ff6600",
      "#ff8c00",
      "#ffa500",
      "#ffcc00",
      "#ffd700",
      "#ffff00",
      "#00cc00",
      "#008000",
      "#3d9970",
      "#00ffcc",
      "#20b2aa",
      "#008080",
      "#00ccff",
      "#87ceeb",
      "#add8e6",
      "#0066ff",
      "#0000ff",
      "#191970",
      "#6a5acd",
      "#800080",
      "#9400d3",
      "#ff69b4",
      "#ff0099",
      "#ff66cc",
      "#ffb6c1",
      "#dc143c",
      "#ff6347",
      "#a52a2a",
      "#d2691e",
      "#cd853f",
      "#808080",
      "#708090",
      "#36454f",
      "#ffffff",
      "#f5f5dc",
      "#fffff0",
      "#000000",
      "#1a1a1a",
      "#2f4f4f",
    ];

    return html`
      <div class="flex flex-wrap gap-3 p-2 justify-center items-center">
        ${hexCodes.map(
          (hexCode) => html`
            <div
              class="w-12 h-12 rounded-lg border-2 border-white/30 cursor-pointer transition-all duration-200 hover:scale-110 hover:shadow-lg ${this.selectedColor === hexCode ? "ring-2 ring-white scale-110" : ""}"
              style="background-color: ${hexCode};"
              title="${hexCode}"
              @click=${() => this.selectColor(hexCode)}
            ></div>
          `,
        )}
      </div>
    `;
  }

  render() {
    if (!this.isActive) return html``;
    return html`
      <o-modal
        id="territoryPatternsModal"
        title="${this.activeTab === "patterns"
          ? translateText("territory_patterns.title")
          : translateText("territory_patterns.colors")}"
      >
        ${this.renderTabNavigation()}
        ${this.renderCurrentSelectionBar()}
        ${this.activeTab === "patterns"
          ? this.renderPatternGrid()
          : this.renderColorSwatchGrid()}
      </o-modal>
    `;
  }

  public async open(affiliateCode?: string) {
    this.isActive = true;
    this.affiliateCode = affiliateCode ?? null;
    this.requestUpdate();
    await this.updateComplete;
    if (this.modalEl) {
      this.modalEl.open();
    }
    await this.updatePreviewButton();
  }

  public close() {
    this.isActive = false;
    this.affiliateCode = null;
    this.modalEl?.close();
  }

  private selectPattern(pattern: PlayerPattern | null) {
    if (pattern === null) {
      this.userSettings.setSelectedPattern(undefined);
    } else {
      const name =
        pattern.colorPalette?.name === undefined
          ? pattern.name
          : `${pattern.name}:${pattern.colorPalette.name}`;

      this.userSettings.setSelectedPattern(`pattern:${name}`);
    }
    this.selectedPattern = pattern;
    this.close();
    void this.updatePreviewButton();
  }

  private selectColor(hexCode: string) {
    this.selectedColor = hexCode;
    this.userSettings.setSelectedColor(hexCode);
    this.close();
    void this.updatePreviewButton();
  }

  private renderColorPreview(
    hexCode: string,
    width: number,
    height: number,
  ): TemplateResult {
    return html`
      <div
        class="rounded"
        style="width: ${width}px; height: ${height}px; background-color: ${hexCode};"
      ></div>
    `;
  }

  public async refresh() {
    this.requestUpdate();
    await this.updateComplete;
    await this.updatePreviewButton();
  }

  private async updatePreviewButton() {
    if (this.previewButton === null) return;
    const size = AdProvider.isMobile ? 60 : 50;
    let preview: TemplateResult;

    if (this.selectedPattern && this.selectedColor) {
      preview = renderPatternPreview(
        this.selectedPattern,
        size,
        size,
        this.selectedColor,
      );
    } else if (this.selectedColor) {
      preview = this.renderColorPreview(this.selectedColor, size, size);
    } else {
      preview = renderPatternPreview(this.selectedPattern ?? null, size, size);
    }

    render(preview, this.previewButton);
  }
}
