import { useCallback, useEffect, useState } from "react";
import api, { ApiError } from "../api/client";

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  /** HTTP status of the failure, when there was one. */
  status: number | null;
  loading: boolean;
  reload: () => void;
  setData: (data: T) => void;
}

/** GET a path, and again whenever it changes. `null` waits. */
export function useApi<T>(path: string | null): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<{ message: string; status: number } | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    if (path === null) return;
    // Ignoring stale answers keeps a slow early search from replacing a later one.
    let current = true;
    setLoading(true);
    setFailure(null);
    api.get<T>(path).then(
      (result) => {
        if (!current) return;
        setData(result);
        setLoading(false);
      },
      (error: unknown) => {
        if (!current) return;
        setData(null);
        setFailure({
          message: error instanceof Error ? error.message : "Something went wrong.",
          status: error instanceof ApiError ? error.status : 0,
        });
        setLoading(false);
      },
    );
    return () => {
      current = false;
    };
  }, [path, turn]);

  const reload = useCallback(() => setTurn((value) => value + 1), []);
  return {
    data,
    error: failure?.message ?? null,
    status: failure?.status ?? null,
    loading,
    reload,
    setData,
  };
}

/** The message in anything thrown. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

/** `value`, once it has stopped changing. */
export function useDebounced<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
