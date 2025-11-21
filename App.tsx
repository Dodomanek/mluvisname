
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

import { useEffect, useRef } from 'react';
import AgentEdit from './components/AgentEdit';
import ControlTray from './components/console/control-tray/ControlTray';
import ErrorScreen from './components/demo/ErrorSreen';
import KeynoteCompanion from './components/demo/keynote-companion/KeynoteCompanion';
import Header from './components/Header';
import UserSettings from './components/UserSettings';
import { LiveAPIProvider, useLiveAPIContext } from './contexts/LiveAPIContext';
import { useUI } from './lib/state';
import cn from 'classnames';

// Component to handle global visual glitches based on audio volume
function VisualEffects() {
    const { volume } = useLiveAPIContext();

    useEffect(() => {
        let animFrame: number;
        
        const animate = () => {
            if (volume > 0.05) {
                // Intensity calculation
                const intensity = Math.min(volume * 20, 10); // 0-10px
                const x = (Math.random() - 0.5) * intensity;
                const y = (Math.random() - 0.5) * intensity;
                const aberr = volume * 5;

                document.body.style.setProperty('--shake-x', `${x}px`);
                document.body.style.setProperty('--shake-y', `${y}px`);
                document.body.style.setProperty('--aberration', `${aberr}px`);
                
            } else {
                document.body.style.setProperty('--shake-x', `0px`);
                document.body.style.setProperty('--shake-y', `0px`);
                document.body.style.setProperty('--aberration', `0px`);
            }
            animFrame = requestAnimationFrame(animate);
        };
        animFrame = requestAnimationFrame(animate);
        return () => cancelAnimationFrame(animFrame);
    }, [volume]);

    return null;
}

function MainApp() {
  const { showUserConfig, showAgentEdit, isInverted, isStrobing } = useUI();
  
  return (
    <div className={cn("app-wrapper", { "inverted": isInverted, "strobing": isStrobing })}>
      {/* 3D Environment Layers */}
      <div className="env-grid-floor" />
      <div className="env-grid-ceiling" />
      <div className="crt-overlay" />
      
      <VisualEffects />
      <ErrorScreen />
      <Header />

      {showUserConfig && <UserSettings />}
      {showAgentEdit && <AgentEdit />}
      <div className="streaming-console">
        <main>
          <div className="main-app-area">
            <KeynoteCompanion />
          </div>

          <ControlTray></ControlTray>
        </main>
      </div>
    </div>
  )
}

/**
 * Main application component that provides a streaming interface for Live API.
 * Manages video streaming state and provides controls for webcam/screen capture.
 */
function App() {
  return (
    <div className="App">
      <LiveAPIProvider>
        <MainApp />
      </LiveAPIProvider>
    </div>
  );
}

export default App;
