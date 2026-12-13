import { useLayoutEffect, useRef } from 'react';
import { CAT_HEIGHT, CAT_WIDTH, drawReminderCat, type CatPose } from './reminderCatScene';

export function ReminderCatDrawing({ pose, quiet }: {pose: CatPose; quiet: boolean}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const start = performance.now();
    let frame = 0;
    function paint(now: number) {
      if (!canvas || !ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const width = Math.round(CAT_WIDTH * dpr), height = Math.round(CAT_HEIGHT * dpr);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.clearRect(0,0,CAT_WIDTH,CAT_HEIGHT);
      drawReminderCat(ctx,pose,Math.max(0,(now-start)/1000),quiet);
      if (!quiet) frame = requestAnimationFrame(paint);
    }
    paint(start);
    const repaint = () => { if (quiet) paint(start); };
    window.addEventListener('resize',repaint);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize',repaint); };
  }, [pose,quiet]);
  return <canvas ref={canvasRef} width={CAT_WIDTH} height={CAT_HEIGHT} className="reminder-cat-drawing" aria-hidden="true" />;
}
