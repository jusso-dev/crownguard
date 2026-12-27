import { useId, useState, type Ref } from "react";
import { parseHex } from "../theme/color";
import { inputClass } from "./ui";

export interface ColorFieldSyncState {
  text: string;
  seen: string;
  seenReset: number;
  touched: boolean;
}

/**
 * Reconcile local hex input state against external value changes (swatch, logo colour extraction, opening a file)
 * and explicit resets (even when `value` itself did not change because invalid text was never applied).
 */
export function reconcileColorField(
  state: ColorFieldSyncState,
  value: string,
  resetKey: number,
): ColorFieldSyncState {
  if (resetKey !== state.seenReset) {
    return {
      text: value.toUpperCase(),
      seen: value,
      seenReset: resetKey,
      touched: false,
    };
  }
  if (value !== state.seen) {
    return {
      text: parseHex(state.text) === value ? state.text : value.toUpperCase(),
      seen: value,
      seenReset: state.seenReset,
      touched: false,
    };
  }
  return state;
}

/** Colour swatch picker plus a hex code box, kept in sync. Invalid hex is flagged and not applied. */
export function ColorField({
  label,
  value,
  onChange,
  resetKey = 0,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  resetKey?: number;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const [text, setText] = useState(value.toUpperCase());
  const [seen, setSeen] = useState(value);
  const [seenReset, setSeenReset] = useState(resetKey);
  const [touched, setTouched] = useState(false);

  // Follow outside changes (swatch, logo colour extraction, opening a file, or reset) without an effect.
  const synced = reconcileColorField({ text, seen, seenReset, touched }, value, resetKey);
  if (
    synced.text !== text ||
    synced.seen !== seen ||
    synced.seenReset !== seenReset ||
    synced.touched !== touched
  ) {
    setText(synced.text);
    setSeen(synced.seen);
    setSeenReset(synced.seenReset);
    setTouched(synced.touched);
  }
  const parsed = parseHex(synced.text);
  const invalid = synced.touched && parsed === null;

  return (
    <div>
      <label htmlFor={`${id}-hex`} className="text-sm font-medium text-ink">
        {label}
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          className="h-10 w-12 shrink-0 cursor-pointer rounded-[var(--radius-control)] border border-field bg-surface p-1"
          value={value}
          onChange={(e) => {
            setTouched(false);
            setText(e.target.value.toUpperCase());
            onChange(e.target.value);
          }}
        />
        <input
          ref={inputRef}
          id={`${id}-hex`}
          className={`${inputClass} font-mono uppercase tabular-nums ${invalid ? "border-danger!" : ""}`}
          value={synced.text}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          placeholder="#0B5D4B"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-err` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            const hex = parseHex(e.target.value);
            if (hex) onChange(hex);
          }}
          onBlur={() => {
            setTouched(true);
            if (parsed) setText(parsed.toUpperCase());
          }}
        />
      </div>
      {invalid && (
        <p id={`${id}-err`} role="alert" className="mt-1 text-xs text-danger">
          Use a hex code like #0B5D4B or #0B5.
        </p>
      )}
    </div>
  );
}
