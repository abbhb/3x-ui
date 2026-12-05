import { useCallback, useEffect, useRef } from 'react';
import type { WorkerCommands, WorkerResults } from './archive.worker';

export function useTrafficWorker() {
  const workerRef = useRef<Worker | undefined>(undefined);
  const nextId = useRef(0);
  const requests = useRef(
    new Map<number, { resolve: (data: unknown) => void; reject: () => void }>(),
  );
  useEffect(() => {
    const worker = new Worker(new URL('./archive.worker.ts', import.meta.url), { type: 'module' });
    const pending = requests.current;
    workerRef.current = worker;
    worker.onmessage = ({ data }) => {
      const request = pending.get(data.id);
      if (!request) return;
      pending.delete(data.id);
      if (data.error) request.reject();
      else request.resolve(data.result);
    };
    const close = () => {
      workerRef.current = undefined;
      worker.terminate();
      pending.forEach((request) => request.reject());
      pending.clear();
    };
    worker.onerror = close;
    return close;
  }, []);

  return useCallback(<K extends keyof WorkerCommands>(type: K, data: WorkerCommands[K]) => {
    return new Promise<WorkerResults[K]>((resolve, reject) => {
      const worker = workerRef.current;
      if (!worker) {
        reject(new Error('Archive worker unavailable'));
        return;
      }
      const id = ++nextId.current;
      requests.current.set(id, {
        resolve: (value) => resolve(value as WorkerResults[K]),
        reject: () => reject(new Error('Archive worker stopped or returned an error')),
      });
      try {
        worker.postMessage({ id, type, data });
      } catch (error) {
        requests.current.delete(id);
        reject(error);
      }
    });
  }, []);
}
