import { useState, useEffect } from "react";

/**
 * Debounces a value by delaying updates until after the specified delay.
 * Used by the server-paged tables so each search keystroke doesn't fire a
 * fetch — only the settled value does (300ms default).
 */
export function useDebounce<T>(value: T, delay: number = 300): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);
    return () => {
      clearTimeout(handler);
    };
  }, [value, delay]);

  return debouncedValue;
}
