var WallpaperPalette = (() => {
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
  var wallpaperPalette_exports = {};
  __export(wallpaperPalette_exports, {
    ART: () => ART,
    PRESET_STYLES: () => PRESET_STYLES,
    RANDOM_PALETTES: () => RANDOM_PALETTES
  });
  const ART = {
    white: "#ffffff",
    black: "#000000",
    cyan: "#7df9ff",
    pink: "#ff6ec4",
    coral: "#ff6b6b",
    night: "#1a1a2e",
    amber: "#f5af19",
    indigo: "#667eea",
    plum: "#764ba2"
  };
  const PRESET_STYLES = [
    { name: "Synthwave", bg: { type: "linear", colors: [{ id: "1", color: "#0d0221", position: 0 }, { id: "2", color: "#711c91", position: 0.55 }, { id: "3", color: "#ea00d9", position: 0.85 }, { id: "4", color: "#ff9a00", position: 1 }], angle: 180, centerX: 0.5, centerY: 0.5 } },
    { name: "Cyberpunk", bg: { type: "mesh", colors: [{ id: "1", color: "#050014", position: 0 }, { id: "2", color: "#00f0ff", position: 0.33 }, { id: "3", color: "#170038", position: 0.66 }, { id: "4", color: "#ff003c", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Neon Noir", bg: { type: "radial", colors: [{ id: "1", color: "#2b0f3a", position: 0 }, { id: "2", color: "#0e0e12", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.35 } },
    { name: "Vaporwave", bg: { type: "linear", colors: [{ id: "1", color: "#ff71ce", position: 0 }, { id: "2", color: "#b967ff", position: 0.35 }, { id: "3", color: "#01cdfe", position: 0.7 }, { id: "4", color: "#05ffa1", position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5 } },
    { name: "Matrix", bg: { type: "linear", colors: [{ id: "1", color: "#000000", position: 0 }, { id: "2", color: "#003b00", position: 0.7 }, { id: "3", color: "#00ff41", position: 1 }], angle: 180, centerX: 0.5, centerY: 0.5 } },
    { name: "Ultraviolet", bg: { type: "mesh", colors: [{ id: "1", color: "#12005e", position: 0 }, { id: "2", color: "#7f00ff", position: 0.33 }, { id: "3", color: "#e100ff", position: 0.66 }, { id: "4", color: "#060010", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Aurora", bg: { type: "mesh", colors: [{ id: "1", color: "#0f0c29", position: 0 }, { id: "2", color: "#302b63", position: 0.33 }, { id: "3", color: "#12c2e9", position: 0.66 }, { id: "4", color: "#f64f59", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Northern Lights", bg: { type: "mesh", colors: [{ id: "1", color: "#005c97", position: 0 }, { id: "2", color: "#363795", position: 0.33 }, { id: "3", color: "#1a1a2e", position: 0.66 }, { id: "4", color: "#00b09b", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Galaxy", bg: { type: "mesh", colors: [{ id: "1", color: "#0f0c29", position: 0 }, { id: "2", color: "#6d28d9", position: 0.33 }, { id: "3", color: "#db2777", position: 0.66 }, { id: "4", color: "#1e1b4b", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Coral Reef", bg: { type: "mesh", colors: [{ id: "1", color: "#f093fb", position: 0 }, { id: "2", color: "#f5576c", position: 0.33 }, { id: "3", color: "#4facfe", position: 0.66 }, { id: "4", color: "#00f2fe", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Sunset", bg: { type: "linear", colors: [{ id: "1", color: "#f953c6", position: 0 }, { id: "2", color: "#b91d73", position: 0.5 }, { id: "3", color: "#f7971e", position: 1 }], angle: 160, centerX: 0.5, centerY: 0.5 } },
    { name: "Dusk", bg: { type: "linear", colors: [{ id: "1", color: "#2c3e50", position: 0 }, { id: "2", color: "#fd746c", position: 0.6 }, { id: "3", color: "#ff9068", position: 1 }], angle: 160, centerX: 0.5, centerY: 0.5 } },
    { name: "Midnight", bg: { type: "linear", colors: [{ id: "1", color: "#1a1a2e", position: 0 }, { id: "2", color: "#16213e", position: 0.5 }, { id: "3", color: "#0f3460", position: 1 }], angle: 160, centerX: 0.5, centerY: 0.5 } },
    { name: "Deep Sea", bg: { type: "linear", colors: [{ id: "1", color: "#000428", position: 0 }, { id: "2", color: "#004e92", position: 1 }], angle: 160, centerX: 0.5, centerY: 0.5 } },
    { name: "Mint", bg: { type: "linear", colors: [{ id: "1", color: "#11998e", position: 0 }, { id: "2", color: "#38ef7d", position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5 } },
    { name: "Peachy", bg: { type: "linear", colors: [{ id: "1", color: "#f7797d", position: 0 }, { id: "2", color: "#fbd786", position: 0.5 }, { id: "3", color: "#c6ffdd", position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5 } },
    { name: "Violet", bg: { type: "linear", colors: [{ id: "1", color: "#4776e6", position: 0 }, { id: "2", color: "#8e54e9", position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5 } },
    { name: "Pastel", bg: { type: "linear", colors: [{ id: "1", color: "#fbc2eb", position: 0 }, { id: "2", color: "#a6c1ee", position: 1 }], angle: 120, centerX: 0.5, centerY: 0.5 } },
    { name: "Midnight", bg: { type: "linear", colors: [{ id: "1", color: "#232526", position: 0 }, { id: "2", color: "#414345", position: 1 }], angle: 160, centerX: 0.5, centerY: 0.5 } },
    { name: "Lava", bg: { type: "linear", colors: [{ id: "1", color: "#200122", position: 0 }, { id: "2", color: "#6f0000", position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5 } },
    { name: "Gold", bg: { type: "linear", colors: [{ id: "1", color: "#f7971e", position: 0 }, { id: "2", color: "#ffd200", position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5 } },
    { name: "Ice", bg: { type: "linear", colors: [{ id: "1", color: "#e0eafc", position: 0 }, { id: "2", color: "#cfdef3", position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5 } },
    { name: "Emerald", bg: { type: "linear", colors: [{ id: "1", color: "#0f9b58", position: 0 }, { id: "2", color: "#00b09b", position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5 } },
    { name: "Rose", bg: { type: "linear", colors: [{ id: "1", color: "#f9a8d4", position: 0 }, { id: "2", color: "#be185d", position: 1 }], angle: 135, centerX: 0.5, centerY: 0.5 } },
    { name: "Forest", bg: { type: "radial", colors: [{ id: "1", color: "#134e5e", position: 0 }, { id: "2", color: "#71b280", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Fire", bg: { type: "radial", colors: [{ id: "1", color: "#f7971e", position: 0 }, { id: "2", color: "#f953c6", position: 0.5 }, { id: "3", color: "#1a1a2e", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Nebula", bg: { type: "radial", colors: [{ id: "1", color: "#6d28d9", position: 0 }, { id: "2", color: "#2563eb", position: 0.5 }, { id: "3", color: "#0f0c29", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.3 } },
    { name: "Solar", bg: { type: "radial", colors: [{ id: "1", color: "#fff200", position: 0 }, { id: "2", color: "#f7971e", position: 0.5 }, { id: "3", color: "#1a1a2e", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Cyber", bg: { type: "radial", colors: [{ id: "1", color: "#00d2ff", position: 0 }, { id: "2", color: "#0a0a0a", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Conic Rainbow", bg: { type: "conic", colors: [{ id: "1", color: "#ff0000", position: 0 }, { id: "2", color: "#ff8800", position: 0.17 }, { id: "3", color: "#ffff00", position: 0.33 }, { id: "4", color: "#00ff00", position: 0.5 }, { id: "5", color: "#0000ff", position: 0.67 }, { id: "6", color: "#ff00ff", position: 0.83 }, { id: "7", color: "#ff0000", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } },
    { name: "Conic Dusk", bg: { type: "conic", colors: [{ id: "1", color: "#f953c6", position: 0 }, { id: "2", color: "#1a1a2e", position: 0.5 }, { id: "3", color: "#f7971e", position: 1 }], angle: 0, centerX: 0.5, centerY: 0.5 } }
  ];
  const RANDOM_PALETTES = [
    ["#0f0c29", "#302b63", "#00d2ff", "#3a7bd5"],
    ["#0a0a0a", "#333399", "#ff00cc", "#00ffcc"],
    ["#1a002e", "#7873f5", "#ff6ec4", "#4adede"],
    ["#000428", "#004e92", "#00c6ff", "#7df9ff"],
    ["#1f005c", "#870160", "#ac255e", "#ffb56b"],
    ["#0d324d", "#7f5a83", "#a188a6", "#9dc5c3"],
    ["#09203f", "#537895", "#84fab0", "#8fd3f4"],
    ["#2d0b00", "#903749", "#e84545", "#ffb961"],
    ["#050505", "#0f9b0f", "#00ff87", "#60efff"],
    ["#232526", "#414345", "#ff512f", "#dd2476"],
    ["#0f2027", "#203a43", "#2c5364", "#00f260"],
    ["#42275a", "#734b6d", "#f8b500", "#fceabb"],
    ["#141e30", "#243b55", "#f12711", "#f5af19"],
    ["#0d0221", "#711c91", "#ea00d9", "#ff9a00"],
    ["#050014", "#170038", "#00f0ff", "#ff003c"],
    ["#12005e", "#7f00ff", "#e100ff", "#fdeff9"]
  ];
  return __toCommonJS(wallpaperPalette_exports);
})();
