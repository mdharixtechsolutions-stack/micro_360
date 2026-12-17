import React, { useEffect, useRef, useState } from 'react';
import { Check, Eraser, PenTool, RotateCcw } from 'lucide-react';

export default function SignaturePad({
  label = 'Signature',
  value = '',
  onChange,
  accentColor = '#1e3a8a',
  height = 128,
}) {
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const hasStrokeRef = useRef(false);
  const [hasInk, setHasInk] = useState(Boolean(value));
  const [editing, setEditing] = useState(!value);

  useEffect(() => {
    setHasInk(Boolean(value));
    if (!value) {
      setEditing(true);
    }
  }, [value]);

  useEffect(() => {
    if (!editing || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    hasStrokeRef.current = false;
  }, [editing, accentColor]);

  function getPoint(e) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || 1);
    const scaleY = canvas.height / (rect.height || 1);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function handlePointerDown(e) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore environments without pointer capture
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getPoint(e);
    drawingRef.current = true;
    hasStrokeRef.current = true;
    setHasInk(true);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function handlePointerMove(e) {
    if (!drawingRef.current || !canvasRef.current) return;
    e.preventDefault();
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    const { x, y } = getPoint(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  }

  function commitCanvas() {
    if (!canvasRef.current || !hasStrokeRef.current) return;
    const dataUrl = canvasRef.current.toDataURL('image/png');
    onChange?.(dataUrl);
  }

  function handlePointerUp(e) {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    commitCanvas();
  }

  function handleClear() {
    hasStrokeRef.current = false;
    setHasInk(false);
    setEditing(true);
    onChange?.('');
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvasRef.current.width, canvasRef.current.height);
      }
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <PenTool className="h-3.5 w-3.5 text-blue-600" />
          <span className="text-xs font-bold uppercase tracking-wide text-slate-700">{label}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {value && !editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3 w-3" />
              Re-sign
            </button>
          )}
          {editing && hasInk && (
            <button
              type="button"
              onClick={() => {
                commitCanvas();
                setEditing(false);
              }}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
            >
              <Check className="h-3 w-3" />
              Save
            </button>
          )}
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
          >
            <Eraser className="h-3 w-3" />
            Clear
          </button>
        </div>
      </div>

      {value && !editing ? (
        <div
          className="flex items-center justify-center rounded-lg border border-dashed border-emerald-300 bg-emerald-50/40 p-2"
          style={{ height }}
        >
          <img src={value} alt={label} className="max-h-full max-w-full object-contain" />
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white">
          <canvas
            ref={canvasRef}
            width={440}
            height={height}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="block w-full cursor-crosshair touch-none"
            style={{ height }}
          />
          {!hasInk && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs font-medium text-slate-400">
              Sign inside box with mouse or touch
            </div>
          )}
        </div>
      )}
    </div>
  );
}
