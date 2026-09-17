import { useCallback, useEffect, useRef, useState } from "react";
import { nextRecognitionPercent, recognitionTimeBudget, recordTimingSample, validTimingSamples } from "./shot-recognition-progress.js";

const TIMING_KEY = "jingyu.shot-recognition-timing.v1";
const initialState = () => ({ status: "idle", stage: "", percent: 0, sampleCount: 0 });

function readSamples() {
  try { return validTimingSamples(JSON.parse(sessionStorage.getItem(TIMING_KEY) || "[]")); }
  catch { return []; }
}

export function useShotRecognitionProgress() {
  const [state, setState] = useState(initialState);
  const run = useRef(null);
  const timer = useRef(null);
  const stop = useCallback(() => { clearInterval(timer.current); timer.current = null; }, []);
  useEffect(() => () => { stop(); run.current = null; }, [stop]);

  const start = useCallback(workload => {
    stop();
    const now = performance.now();
    const samples = readSamples();
    const budget = recognitionTimeBudget(workload, samples);
    run.current = { ...budget, samples, startedAt: now, tickAt: now, stage: "scanning", stageProgress: 0, percent: 0 };
    setState({ status: "running", stage: "scanning", percent: 0, sampleCount: budget.sampleCount });
    timer.current = setInterval(() => {
      const current = run.current;
      if (!current) return;
      const time = performance.now();
      current.percent = nextRecognitionPercent({ ...current, previous: current.percent, elapsedMs: time - current.startedAt, deltaMs: Math.min(1000, time - current.tickAt) });
      current.tickAt = time;
      setState({ status: "running", stage: current.stage, percent: current.percent, sampleCount: current.sampleCount });
    }, 250);
  }, [stop]);

  const report = useCallback((stage, value) => {
    if (!run.current) return;
    run.current.stage = stage;
    run.current.stageProgress = value;
    setState(current => ({ ...current, stage }));
  }, []);

  const complete = useCallback(() => {
    const current = run.current;
    if (!current) return;
    stop();
    run.current = null;
    // Anonymous durations only: no prompt, media, account or record data.
    try { sessionStorage.setItem(TIMING_KEY, JSON.stringify(recordTimingSample(current.samples, performance.now() - current.startedAt, current.baselineMs))); } catch { /* Storage can be unavailable; recognition still succeeds. */ }
    setState({ status: "completed", stage: current.stage, percent: 100, sampleCount: current.sampleCount });
  }, [stop]);

  const fail = useCallback(() => {
    stop();
    run.current = null;
    setState(current => ({ ...current, status: "failed" }));
  }, [stop]);

  const reset = useCallback(() => {
    stop();
    run.current = null;
    setState(initialState());
  }, [stop]);

  return { state, start, report, complete, fail, reset };
}
