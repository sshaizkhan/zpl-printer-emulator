import { useEffect, useState } from 'react';
import { check } from './api';

const PAUSE_MS = 400; // in typing

/** The problems in ZPL for a printer, or null while they are not known. */
export function useCheck({ id, density, width, height, unit, sizeFromZpl }, zpl) {
  const [result, setResult] = useState({ zpl: '', problems: null });

  // The size of the label matters too
  useEffect(() => {
    if (!zpl.trim()) return undefined;
    let isCurrent = true;
    const timer = setTimeout(async () => {
      const problems = await check(id, zpl).catch(() => null); // sending it will tell what is wrong
      if (isCurrent) setResult({ zpl, problems });
    }, PAUSE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [id, density, width, height, unit, sizeFromZpl, zpl]);

  return result.zpl === zpl ? result.problems : null;
}
