
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
/**
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {
  createWorketFromSrc,
  registeredWorklets,
} from './audioworklet-registry';
import { AmbienceType, VoiceEffect } from './presets/agents';

export class AudioStreamer {
  private sampleRate: number = 24000;
  // Reduced buffer size for lower latency
  private bufferSize: number = 2048; 
  private audioQueue: Float32Array[] = [];
  private isPlaying: boolean = false;
  private isStreamComplete: boolean = false;
  private scheduledTime: number = 0;
  // Ultra low latency setting
  private initialBufferTime: number = 0.005; 
  
  public gainNode: GainNode;
  public analyser: AnalyserNode; // Added for Oscilloscope
  
  // Recording Logic
  private recordDestination: MediaStreamAudioDestinationNode;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];

  // DSP Nodes
  private masterBus: GainNode;
  private effectInput: GainNode;
  private effectOutput: GainNode;
  private currentEffectNodes: AudioNode[] = [];

  // Ambience Nodes
  private ambienceGain: GainNode;
  private currentAmbienceNodes: AudioNode[] = [];

  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private scheduleTimeoutId: number | null = null;

  public onComplete = () => {};

  constructor(public context: AudioContext) {
    // Audio Graph: 
    // Source -> EffectInput -> [DSP Nodes] -> EffectOutput -> MasterBus -> GainNode -> Destination
    //                                                                   -> Analyser -> RecordDest
    
    this.gainNode = this.context.createGain();
    this.masterBus = this.context.createGain();
    this.effectInput = this.context.createGain();
    this.effectOutput = this.context.createGain();

    // Visualization Node (Oscilloscope)
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.5;

    // Recording Node
    this.recordDestination = this.context.createMediaStreamDestination();

    this.ambienceGain = this.context.createGain();
    this.ambienceGain.gain.value = 0.15; // Subtle background volume
    // Ambience goes to master bus too, so it gets recorded/visualized
    this.ambienceGain.connect(this.masterBus); 

    // Default wiring
    this.effectInput.connect(this.effectOutput);
    this.effectOutput.connect(this.masterBus);
    
    // Master Bus splits to Output, Analyser, and Recorder
    this.masterBus.connect(this.gainNode);
    this.masterBus.connect(this.analyser);
    this.masterBus.connect(this.recordDestination);

    this.gainNode.connect(this.context.destination);

    this.addPCM16 = this.addPCM16.bind(this);
    this.scheduleNextBuffer = this.scheduleNextBuffer.bind(this);
  }

  // --- RECORDING METHODS ---

  startRecording() {
    this.recordedChunks = [];
    try {
      this.mediaRecorder = new MediaRecorder(this.recordDestination.stream);
      
      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          this.recordedChunks.push(event.data);
        }
      };

      this.mediaRecorder.start();
      console.log("AudioStreamer: Recording started");
    } catch (e) {
      console.error("Failed to start recording", e);
    }
  }

  async stopRecording(): Promise<Blob> {
    return new Promise((resolve) => {
        if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
            resolve(new Blob(this.recordedChunks, { type: 'audio/webm' }));
            return;
        }

        this.mediaRecorder.onstop = () => {
            const blob = new Blob(this.recordedChunks, { type: 'audio/webm' });
            this.recordedChunks = [];
            console.log("AudioStreamer: Recording finished", blob.size);
            resolve(blob);
        };

        this.mediaRecorder.stop();
    });
  }

  // --- DSP & AMBIENCE ---

  setAmbience(type: AmbienceType) {
      // 1. Cleanup
      this.currentAmbienceNodes.forEach(node => {
          try { node.disconnect(); (node as any).stop?.(); } catch(e) {}
      });
      this.currentAmbienceNodes = [];
      
      if (type === 'none') return;

      const ctx = this.context;
      const gain = ctx.createGain();
      gain.connect(this.ambienceGain);
      this.currentAmbienceNodes.push(gain);

      switch (type) {
        case 'static':
          // Background hiss (Radio static)
          {
              const bufferSize = ctx.sampleRate * 4; 
              const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
              const data = buffer.getChannelData(0);
              for (let i = 0; i < bufferSize; i++) {
                  data[i] = (Math.random() * 2 - 1) * 0.1;
              }
              const noise = ctx.createBufferSource();
              noise.buffer = buffer;
              noise.loop = true;
              
              const filter = ctx.createBiquadFilter();
              filter.type = 'lowpass';
              filter.frequency.value = 800;

              noise.connect(filter);
              filter.connect(gain);
              noise.start();
              gain.gain.value = 0.3;
              this.currentAmbienceNodes.push(noise, filter);
          }
          break;
          
        case 'drone':
          // Dark industrial hum
          {
              const osc1 = ctx.createOscillator();
              osc1.type = 'sawtooth';
              osc1.frequency.value = 60;
              
              const osc2 = ctx.createOscillator();
              osc2.type = 'sine';
              osc2.frequency.value = 62; // Detuned

              const filter = ctx.createBiquadFilter();
              filter.type = 'lowpass';
              filter.frequency.value = 120;

              osc1.connect(filter);
              osc2.connect(filter);
              filter.connect(gain);
              
              osc1.start();
              osc2.start();
              gain.gain.value = 0.4;
              this.currentAmbienceNodes.push(osc1, osc2, filter);
          }
          break;

        case 'pulsing':
          // Unsettling heartbeat / throbbing
          {
              const osc = ctx.createOscillator();
              osc.frequency.value = 50;
              
              const lfo = ctx.createOscillator();
              lfo.frequency.value = 1.5; // Pulse speed

              const lfoGain = ctx.createGain();
              lfoGain.gain.value = 500;

              lfo.connect(lfoGain);
              
              const mainAmp = ctx.createGain();
              osc.connect(mainAmp);
              lfo.connect(mainAmp.gain);
              
              mainAmp.connect(gain);
              osc.start();
              lfo.start();
              gain.gain.value = 0.5;
              this.currentAmbienceNodes.push(osc, lfo, lfoGain, mainAmp);
          }
          break;
      }
  }

  setEffect(effect: VoiceEffect) {
    this.currentEffectNodes.forEach(node => {
        try { node.disconnect(); } catch(e) {}
    });
    this.currentEffectNodes = [];
    this.effectInput.disconnect();
    this.effectOutput.disconnect();

    // Reset chains
    this.effectInput = this.context.createGain();
    this.effectOutput = this.context.createGain();
    this.effectOutput.connect(this.masterBus); 

    const ctx = this.context;

    switch (effect) {
        case 'robot':
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            osc.frequency.value = 50; 

            const ringGain = ctx.createGain();
            ringGain.gain.value = 0; 

            osc.connect(ringGain.gain);
            
            const dry = ctx.createGain();
            dry.gain.value = 0.90; 
            const wet = ctx.createGain();
            wet.gain.value = 0.10; 

            this.effectInput.connect(dry);
            this.effectInput.connect(ringGain);
            
            dry.connect(this.effectOutput);
            ringGain.connect(wet);
            wet.connect(this.effectOutput);
            
            osc.start();
            this.currentEffectNodes.push(osc, ringGain, dry, wet);
            break;

        case 'aggressive':
            const dist = ctx.createWaveShaper();
            dist.curve = this.makeDistortionCurve(20); 
            dist.oversample = 'none';

            const compressor = ctx.createDynamicsCompressor();
            compressor.threshold.value = -10; 
            compressor.ratio.value = 4; 

            this.effectInput.connect(dist);
            dist.connect(compressor);
            compressor.connect(this.effectOutput);

            this.currentEffectNodes.push(dist, compressor);
            break;

        case 'echo':
            const delay = ctx.createDelay();
            delay.delayTime.value = 0.15; 

            const feedback = ctx.createGain();
            feedback.gain.value = 0.1; 

            const wetLevel = ctx.createGain();
            wetLevel.gain.value = 0.15; 

            this.effectInput.connect(this.effectOutput);
            
            this.effectInput.connect(delay);
            delay.connect(feedback);
            feedback.connect(delay); 
            delay.connect(wetLevel);
            wetLevel.connect(this.effectOutput);

            this.currentEffectNodes.push(delay, feedback, wetLevel);
            break;

        case 'phone':
            const lowpass = ctx.createBiquadFilter();
            lowpass.type = 'lowpass';
            lowpass.frequency.value = 3500; 

            const highpass = ctx.createBiquadFilter();
            highpass.type = 'highpass';
            highpass.frequency.value = 300; 

            const phoneDist = ctx.createWaveShaper();
            phoneDist.curve = this.makeDistortionCurve(5); 

            this.effectInput.connect(lowpass);
            lowpass.connect(highpass);
            highpass.connect(phoneDist);
            phoneDist.connect(this.effectOutput);

            this.currentEffectNodes.push(lowpass, highpass, phoneDist);
            break;

        default:
            this.effectInput.connect(this.effectOutput);
            break;
    }
  }

  private makeDistortionCurve(amount: number) {
    const k = typeof amount === 'number' ? amount : 50;
    const n_samples = 44100;
    const curve = new Float32Array(n_samples);
    const deg = Math.PI / 180;
    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / n_samples - 1;
      curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  async addWorklet<T extends (d: any) => void>(
    workletName: string,
    workletSrc: string,
    handler: T
  ): Promise<this> {
    let workletsRecord = registeredWorklets.get(this.context);
    if (workletsRecord && workletsRecord[workletName]) {
      workletsRecord[workletName].handlers.push(handler);
      return Promise.resolve(this);
    }

    if (!workletsRecord) {
      registeredWorklets.set(this.context, {});
      workletsRecord = registeredWorklets.get(this.context)!;
    }

    workletsRecord[workletName] = { handlers: [handler] };

    const src = createWorketFromSrc(workletName, workletSrc);
    await this.context.audioWorklet.addModule(src);
    const worklet = new AudioWorkletNode(this.context, workletName);

    workletsRecord[workletName].node = worklet;

    return this;
  }

  private _processPCM16Chunk(chunk: Uint8Array): Float32Array {
    const float32Array = new Float32Array(chunk.length / 2);
    const dataView = new DataView(chunk.buffer);

    for (let i = 0; i < chunk.length / 2; i++) {
      try {
        const int16 = dataView.getInt16(i * 2, true);
        float32Array[i] = int16 / 32768;
      } catch (e) {
        console.error(e);
      }
    }
    return float32Array;
  }

  addPCM16(chunk: Uint8Array) {
    this.isStreamComplete = false;
    let processingBuffer = this._processPCM16Chunk(chunk);
    
    while (processingBuffer.length >= this.bufferSize) {
      const buffer = processingBuffer.slice(0, this.bufferSize);
      this.audioQueue.push(buffer);
      processingBuffer = processingBuffer.slice(this.bufferSize);
    }
    
    if (processingBuffer.length > 0) {
      this.audioQueue.push(processingBuffer);
    }
    
    if (!this.isPlaying) {
      this.isPlaying = true;
      if (this.context.state === 'suspended') {
        this.context.resume();
      }
      this.scheduledTime = this.context.currentTime + this.initialBufferTime;
      this.scheduleNextBuffer();
    }
  }

  private createAudioBuffer(audioData: Float32Array): AudioBuffer {
    const audioBuffer = this.context.createBuffer(
      1,
      audioData.length,
      this.sampleRate
    );
    audioBuffer.getChannelData(0).set(audioData);
    return audioBuffer;
  }

  private scheduleNextBuffer() {
    if (this.scheduleTimeoutId) {
      clearTimeout(this.scheduleTimeoutId);
      this.scheduleTimeoutId = null;
    }

    if (this.audioQueue.length === 0) {
      this.isPlaying = false;
      if (this.isStreamComplete && this.activeSources.size === 0) {
        this.onComplete();
      }
      return;
    }

    const SCHEDULE_AHEAD_TIME = 0.1; 

    while (
      this.audioQueue.length > 0 &&
      this.scheduledTime < this.context.currentTime + SCHEDULE_AHEAD_TIME
    ) {
      const audioData = this.audioQueue.shift()!;
      const audioBuffer = this.createAudioBuffer(audioData);
      const source = this.context.createBufferSource();
      this.activeSources.add(source);

      source.onended = () => {
        this.activeSources.delete(source);
        if (
          this.isStreamComplete &&
          this.activeSources.size === 0 &&
          this.audioQueue.length === 0
        ) {
          this.onComplete();
        }
      };

      source.buffer = audioBuffer;
      source.connect(this.effectInput);

      const worklets = registeredWorklets.get(this.context);

      if (worklets) {
        Object.values(worklets).forEach(({ node, handlers }) => {
          if (node) {
            source.connect(node);
            node.port.onmessage = (ev: MessageEvent) => {
              handlers.forEach(handler => handler.call(node.port, ev));
            };
            node.connect(this.context.destination);
          }
        });
      }
      
      if (this.scheduledTime < this.context.currentTime) {
          this.scheduledTime = this.context.currentTime;
      }

      const startTime = this.scheduledTime;
      source.start(startTime);
      this.scheduledTime += audioBuffer.duration;
    }

    const delay = (this.scheduledTime - this.context.currentTime) * 1000 - 20;
    this.scheduleTimeoutId = window.setTimeout(
      this.scheduleNextBuffer,
      Math.max(0, delay)
    );
  }

  /**
   * Plays a raw audio buffer (from AudioRecorder) immediately with effect
   * @param audioData Float32Array of audio samples
   * @param sampleRate Sample rate of the source audio
   * @param playbackRate Speed/Pitch multiplier (2.0 = chipmunk, 0.5 = demon)
   */
  playBuffer(audioData: Float32Array, sampleRate: number, playbackRate: number = 1.0) {
      if (this.context.state === 'suspended') {
          this.context.resume();
      }

      const buffer = this.context.createBuffer(1, audioData.length, sampleRate);
      buffer.getChannelData(0).set(audioData);
      
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = playbackRate; // Changes speed AND pitch
      
      // Bypass standard effect input to avoid double processing if needed, 
      // but going through effectInput allows the 'Ambience/VoiceEffect' to apply ON TOP 
      // of the playback rate change, which is even more chaotic.
      source.connect(this.effectInput);
      
      source.start();
      this.activeSources.add(source);
      source.onended = () => this.activeSources.delete(source);
  }

  interrupt() {
    this.isPlaying = false;
    this.audioQueue = [];

    if (this.scheduleTimeoutId) {
      clearTimeout(this.scheduleTimeoutId);
      this.scheduleTimeoutId = null;
    }

    for (const source of this.activeSources) {
      source.onended = null;
      try {
        source.stop();
      } catch (e) {
      }
      source.disconnect();
    }
    this.activeSources.clear();
    this.scheduledTime = this.context.currentTime;
  }

  stop() {
    this.isPlaying = false;
    this.isStreamComplete = true;
    this.audioQueue = [];
    this.setAmbience('none');
    this.stopRecording();

    if (this.scheduleTimeoutId) {
      clearTimeout(this.scheduleTimeoutId);
      this.scheduleTimeoutId = null;
    }

    for (const source of this.activeSources) {
      source.onended = null;
      try {
        source.stop();
      } catch (e) {
      }
      source.disconnect();
    }
    this.activeSources.clear();

    this.gainNode.gain.cancelScheduledValues(this.context.currentTime);
    this.gainNode.gain.setValueAtTime(
      this.gainNode.gain.value,
      this.context.currentTime
    );
    this.gainNode.gain.linearRampToValueAtTime(
      0,
      this.context.currentTime + 0.05
    );
  }

  async resume() {
    if (this.context.state === 'suspended') {
      await this.context.resume();
    }
    this.isStreamComplete = false;
    this.scheduledTime = this.context.currentTime + this.initialBufferTime;
    this.gainNode.gain.cancelScheduledValues(this.context.currentTime);
    this.gainNode.gain.setValueAtTime(1, this.context.currentTime);
    this.startRecording(); 
  }

  complete() {
    this.isStreamComplete = true;
    if (!this.isPlaying && this.activeSources.size === 0) {
      this.onComplete();
    }
  }
}

let lastOut = 0;
