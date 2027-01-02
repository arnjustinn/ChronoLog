import { useEffect, useState } from 'react';

/**
 * Debounces rapid text/filter changes so search-backed API endpoints
 * do not fire on every single keystroke.
 */
export function useDebouncedValue<T>(value: T, delayMs = 240): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
