"use client";

import { useId } from "react";

/** A few choices side by side, one picked (real radio buttons, 44 px targets). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset aria-label={label} className="flex rounded-[16px] bg-white p-1">
      {options.map((o) => (
        <label
          key={o.value}
          className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-[12px] px-3 text-sm font-semibold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-teal has-[:disabled]:opacity-60 ${
            value === o.value ? "bg-violet text-white" : "text-ink-3 hover:text-ink"
          }`}
        >
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            disabled={disabled}
            onChange={() => onChange(o.value)}
            className="sr-only"
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}
