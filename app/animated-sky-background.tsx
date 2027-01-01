"use client";

import { useEffect, useRef } from "react";
import { gsap } from "gsap";
import * as THREE from "three";

type TimeOfDay = "morning" | "evening";
type SkyUniforms = {
  uTime: { value: number };
  uEvening: { value: number };
};

const vertexShader = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position, 1.0);
  }
`;

const fragmentShader = `
  uniform float uTime;
  uniform float uEvening;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 cell = floor(p);
    vec2 local = fract(p);
    local = local * local * (3.0 - 2.0 * local);
    float bottom = mix(hash(cell), hash(cell + vec2(1.0, 0.0)), local.x);
    float top = mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), local.x);
    return mix(bottom, top, local.y);
  }

  float cloudNoise(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int octave = 0; octave < 3; octave++) {
      value += noise(p) * amplitude;
      p *= 2.0;
      amplitude *= 0.5;
    }
    return value;
  }

  void main() {
    vec2 uv = vUv;
    float time = uTime;
    vec2 drift = uv + vec2(time * 0.012, sin(uv.y * 5.0 + time * 0.12) * 0.025);
    float clouds = cloudNoise(drift * 3.2);
    float wave = sin((uv.x * 0.9 + uv.y * 1.7 + clouds * 0.42 + time * 0.025) * 9.0) * 0.5 + 0.5;
    float silk = smoothstep(0.64, 0.98, wave);
    float height = smoothstep(0.0, 1.0, uv.y);

    vec3 morning = mix(vec3(0.52, 0.66, 0.91), vec3(0.87, 0.91, 0.97), height);
    vec3 evening = mix(vec3(0.075, 0.12, 0.22), vec3(0.18, 0.27, 0.42), height);
    vec3 color = mix(morning, evening, uEvening);
    vec3 light = mix(vec3(0.97, 0.985, 1.0), vec3(0.4, 0.55, 0.78), uEvening);
    color += light * silk * mix(0.2, 0.12, uEvening);
    color += (clouds - 0.45) * mix(0.12, 0.09, uEvening);

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export default function AnimatedSkyBackground({ timeOfDay }: { timeOfDay: TimeOfDay }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const uniformsRef = useRef<SkyUniforms | null>(null);
  const renderStaticRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: false,
        powerPreference: "low-power",
      });
    } catch (error) {
      console.warn("Animated sky unavailable; showing the CSS background instead.", error);
      return;
    }

    const uniforms: SkyUniforms = {
      uTime: { value: 0 },
      uEvening: { value: 0 },
    };
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 1;
    const geometry = new THREE.PlaneGeometry(2, 2);
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    scene.add(new THREE.Mesh(geometry, material));

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
    renderer.setSize(host.clientWidth, host.clientHeight, false);
    host.appendChild(renderer.domElement);

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let previousFrame = 0;
    const renderStatic = () => renderer.render(scene, camera);
    const animate = (now: number) => {
      if (now - previousFrame >= 1000 / 30) {
        if (previousFrame) uniforms.uTime.value += Math.min(now - previousFrame, 50) / 1000;
        previousFrame = now;
        renderStatic();
      }
    };
    const syncMotionPreference = () => {
      if (reducedMotion.matches) {
        renderer.setAnimationLoop(null);
        renderStatic();
      } else {
        previousFrame = 0;
        renderer.setAnimationLoop(animate);
      }
    };
    const resizeObserver = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = host;
      if (!clientWidth || !clientHeight) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
      renderer.setSize(clientWidth, clientHeight, false);
      renderStatic();
    });

    uniformsRef.current = uniforms;
    renderStaticRef.current = renderStatic;
    resizeObserver.observe(host);
    reducedMotion.addEventListener("change", syncMotionPreference);
    syncMotionPreference();

    return () => {
      reducedMotion.removeEventListener("change", syncMotionPreference);
      resizeObserver.disconnect();
      renderer.setAnimationLoop(null);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      uniformsRef.current = null;
      renderStaticRef.current = null;
    };
  }, []);

  useEffect(() => {
    const eveningUniform = uniformsRef.current?.uEvening;
    if (!eveningUniform) return;

    gsap.killTweensOf(eveningUniform);
    const target = timeOfDay === "evening" ? 1 : 0;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.set(eveningUniform, { value: target });
      renderStaticRef.current?.();
      return;
    }

    gsap.to(eveningUniform, {
      value: target,
      duration: 2.4,
      ease: "power2.inOut",
    });

    return () => gsap.killTweensOf(eveningUniform);
  }, [timeOfDay]);

  return <div className="tf-sky-canvas" ref={hostRef} aria-hidden="true" />;
}
