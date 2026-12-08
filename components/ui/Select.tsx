"use client";

import { useState } from "react";
import {
  Field,
  Label,
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from "@headlessui/react";
import { Check, ChevronDown } from "lucide-react";
import { fieldLabel } from "./form-styles";

export interface SelectOption {
  value: string;
  label: string;
}

// Seletor com menu estilizado (Headless UI Listbox) no lugar do <select> nativo, cujo menu é
// desenhado pelo sistema e não segue o tema. Funciona dentro de <form> de server action: o `name`
// gera um input escondido com o valor escolhido. Teclado e leitor de tela vêm do Listbox.
export function Select({
  name,
  label,
  options,
  defaultValue,
  className = "",
}: {
  name: string;
  label: string;
  options: SelectOption[];
  defaultValue?: string;
  className?: string;
}) {
  const [value, setValue] = useState(defaultValue ?? options[0]?.value ?? "");
  const selected = options.find((o) => o.value === value);

  return (
    <Field className={className}>
      <Label className={fieldLabel}>{label}</Label>
      <Listbox name={name} value={value} onChange={setValue}>
        <ListboxButton className="group relative mt-1 flex w-full min-w-36 items-center justify-between gap-3 rounded-lg border border-overlay/[0.08] bg-base/60 py-2 pl-3 pr-2 text-left text-sm text-fg transition-colors hover:border-accent/30 focus:outline-none data-[focus]:border-accent/40 data-[open]:border-accent/40 data-[focus]:ring-2 data-[focus]:ring-accent/20">
          <span className="truncate">{selected?.label ?? "—"}</span>
          <ChevronDown
            aria-hidden
            className="h-4 w-4 shrink-0 text-fg-subtle transition-transform duration-200 group-data-[open]:rotate-180"
          />
        </ListboxButton>
        <ListboxOptions
          anchor="bottom start"
          transition
          className="z-50 w-[var(--button-width)] min-w-40 rounded-xl border border-overlay/[0.08] bg-surface-raised p-1 shadow-[0_12px_32px_-8px_var(--shadow-card)] transition [--anchor-gap:6px] focus:outline-none data-[closed]:-translate-y-1 data-[closed]:opacity-0 data-[enter]:duration-150 data-[leave]:duration-100 data-[enter]:ease-out data-[leave]:ease-in"
        >
          {options.map((o) => (
            <ListboxOption
              key={o.value}
              value={o.value}
              className="group flex cursor-pointer select-none items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm text-fg-muted transition-colors data-[focus]:bg-accent/10 data-[selected]:font-medium data-[focus]:text-fg-strong data-[selected]:text-accent-fg"
            >
              <span className="truncate">{o.label}</span>
              <Check
                aria-hidden
                className="invisible h-4 w-4 shrink-0 group-data-[selected]:visible"
              />
            </ListboxOption>
          ))}
        </ListboxOptions>
      </Listbox>
    </Field>
  );
}
