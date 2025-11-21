
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
type BasicFaceProps = {
  ctx: CanvasRenderingContext2D;
  mouthScale: number;
  eyeScale: number;
  color?: string;
  intensity?: number; // 0 to 1
  analyser?: AnalyserNode;
};

// Helper for random glitch offsets
const noise = (seed: number) => {
  return Math.sin(seed * 9999) * 10000 - Math.floor(Math.sin(seed * 9999) * 10000);
};

let dataArray: Uint8Array;

export function renderBasicFace(props: BasicFaceProps) {
  const {
    ctx,
    mouthScale,
    color,
    intensity = 0,
    analyser
  } = props;

  const { width, height } = ctx.canvas;
  
  // --- RETRO OSCILLOSCOPE RENDERER ---

  // CRT Fade / Phosphorus Persistence
  ctx.fillStyle = 'rgba(0, 5, 0, 0.25)'; 
  ctx.fillRect(0, 0, width, height);

  const strokeColor = color || '#00ff00';

  // Draw Grid
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0, 50, 0, 0.5)';
  ctx.beginPath();
  for (let i = 0; i < width; i += 40) {
      ctx.moveTo(i, 0);
      ctx.lineTo(i, height);
  }
  for (let i = 0; i < height; i += 40) {
      ctx.moveTo(0, i);
      ctx.lineTo(width, i);
  }
  ctx.stroke();

  // Waveform Style
  ctx.lineWidth = 2 + intensity * 3;
  ctx.strokeStyle = strokeColor;
  ctx.shadowBlur = 10 + intensity * 20;
  ctx.shadowColor = strokeColor;

  if (analyser) {
    if (!dataArray || dataArray.length !== analyser.fftSize) {
        dataArray = new Uint8Array(analyser.fftSize);
    }
    analyser.getByteTimeDomainData(dataArray);

    ctx.beginPath();
    
    const sliceWidth = width * 1.0 / analyser.fftSize;
    let x = 0;

    // Draw the waveform
    for(let i = 0; i < analyser.fftSize; i++) {
        const v = dataArray[i] / 128.0; // 0..2 -> normalized around 1
        
        // Add glitch to the wave based on intensity
        let y = (v * height / 2);
        
        if (intensity > 0.1) {
            const jitter = (noise(i + Date.now()) - 0.5) * intensity * 50;
            y += jitter;
        }

        if(i === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }

        x += sliceWidth;
    }

    ctx.stroke();
  } else {
    // Fallback if no analyser (Draw flat line with noise)
    ctx.beginPath();
    ctx.moveTo(0, height/2);
    for(let i=0; i<width; i+=10) {
        ctx.lineTo(i, height/2 + (Math.random()-0.5)*5);
    }
    ctx.stroke();
  }

  // --- DECORATIVE HUD ELEMENTS (Cyberpunk Style) ---
  const time = Date.now() / 1000;

  // Rotating reticle
  ctx.save();
  ctx.translate(width/2, height/2);
  ctx.rotate(time * 0.5);
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.1 + intensity * 0.2})`;
  ctx.lineWidth = 1;
  ctx.setLineDash([10, 20]);
  ctx.beginPath();
  ctx.arc(0, 0, width/2 - 20, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Volume bars on side
  const bars = 10;
  ctx.fillStyle = strokeColor;
  for(let i=0; i<bars; i++) {
      if (i/bars < intensity * 1.5) {
          const h = height / bars;
          ctx.fillRect(width - 20, height - (i * h) - h, 10, h - 2);
          ctx.fillRect(10, height - (i * h) - h, 10, h - 2);
      }
  }

  // Scanlines
  ctx.fillStyle = "rgba(0,0,0,0.1)";
  for(let i=0; i<height; i+=4) {
      ctx.fillRect(0, i, width, 1);
  }
}
