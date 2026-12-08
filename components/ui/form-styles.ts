// Classes compartilhadas dos formulários (painel admin e afins). Só tokens semânticos.
export const fieldLabel = "block text-xs text-fg-subtle";

// inputBase sem largura (para quem define a própria, ex. w-64); inputClass ocupa a linha toda
export const inputBase =
  "mt-1 block rounded-lg border border-overlay/[0.08] bg-base/60 px-3 py-2 text-sm text-fg placeholder:text-fg-faint focus:border-accent/40 focus:outline-none focus:ring-2 focus:ring-accent/20";

export const inputClass = `${inputBase} w-full`;

export const buttonPrimary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

export const buttonSecondary =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-overlay/[0.08] bg-overlay/[0.04] px-4 py-2 text-sm font-medium text-fg transition-colors hover:border-accent/30 hover:text-accent-fg";

export const buttonDanger =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-danger px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-danger/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-danger/40";
