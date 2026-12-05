// Runs the travel extraction off the page's main thread, so the page stays responsive while gigabytes are read.
import { extractTravel } from './travel';

self.onmessage = async (ev: MessageEvent<{ files: File[] }>) => {
  try {
    const result = await extractTravel(ev.data.files, (phase, fraction) => self.postMessage({ type: 'progress', phase, fraction }));
    self.postMessage({ type: 'result', result });
  } catch (e) {
    self.postMessage({ type: 'error', message: (e as Error).message });
  }
};
