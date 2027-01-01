"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type CurrentWeather = {
  temperature: number;
  weatherCode: number;
  summary: string;
};

type WeatherStatus = "loading" | "ready" | "error";
type LocationStatus = "loading" | "ready" | "error";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function weatherDescription(code: number): string {
  if (code === 0) return "Clear skies";
  if (code === 1) return "Mostly clear";
  if (code === 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code === 45 || code === 48) return "Foggy";
  if (code >= 51 && code <= 57) return "Drizzle";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "Rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "Snow";
  if (code >= 95 && code <= 99) return "Thunderstorms";
  return "Current conditions";
}

function parseCurrentWeather(payload: unknown): CurrentWeather {
  if (!isRecord(payload) || !isRecord(payload.current)) {
    throw new Error("Weather service returned incomplete current conditions.");
  }
  const current = payload.current;
  const temperature = current.temperature_2m;
  const weatherCode = current.weather_code;
  if (
    typeof temperature !== "number" ||
    !Number.isFinite(temperature) ||
    typeof weatherCode !== "number" ||
    !Number.isFinite(weatherCode)
  ) {
    throw new Error("Weather service returned invalid current conditions.");
  }

  return {
    temperature,
    weatherCode,
    summary: weatherDescription(weatherCode),
  };
}

function WeatherIllustration({ weatherCode }: { weatherCode: number }) {
  const showSun = weatherCode <= 2;
  const showCloud = weatherCode !== 0 && weatherCode !== 1;
  const isSnow = (weatherCode >= 71 && weatherCode <= 77) || weatherCode === 85 || weatherCode === 86;
  const isRain = !isSnow && (
    (weatherCode >= 51 && weatherCode <= 67) ||
    (weatherCode >= 80 && weatherCode <= 82) ||
    (weatherCode >= 95 && weatherCode <= 99)
  );

  return (
    <svg className="tf-weather-art" viewBox="0 0 220 165" role="img" aria-label={weatherDescription(weatherCode)}>
      <defs>
        <radialGradient id="tf-weather-sun" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#fff78a" />
          <stop offset="58%" stopColor="#ffd83f" />
          <stop offset="100%" stopColor="#ff9f1c" />
        </radialGradient>
        <linearGradient id="tf-weather-cloud" x1="0" x2="0.3" y1="0" y2="1">
          <stop offset="0%" stopColor="#f5fdff" />
          <stop offset="55%" stopColor="#b7e6fa" />
          <stop offset="100%" stopColor="#81b9ef" />
        </linearGradient>
        <filter id="tf-weather-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="12" />
        </filter>
        <filter id="tf-weather-shadow" x="-30%" y="-30%" width="160%" height="170%">
          <feDropShadow dx="0" dy="8" stdDeviation="7" floodColor="#63a4e4" floodOpacity=".22" />
        </filter>
      </defs>
      {showSun && (
        <g>
          <circle cx="133" cy="69" r="41" fill="#ffe57b" opacity=".34" filter="url(#tf-weather-glow)" />
          <path d="M133 20v-8m0 114v-8m49-49h8m-114 0h8m83-35 6-6m-80 80 6-6m68 0 6 6m-80-80 6 6" fill="none" stroke="#ffb52e" strokeLinecap="round" strokeWidth="8" />
          <circle cx="133" cy="69" r="32" fill="url(#tf-weather-sun)" />
        </g>
      )}
      {showCloud && (
        <path
          d="M67 127c-22 0-38-15-38-35 0-19 15-34 34-35 9-25 33-41 60-37 24 3 42 22 44 46 21 2 36 16 36 34 0 16-14 27-34 27H67Z"
          fill="url(#tf-weather-cloud)"
          filter="url(#tf-weather-shadow)"
        />
      )}
      {isRain && (
        <g fill="none" stroke="#55a4e6" strokeLinecap="round" strokeWidth="5">
          <path d="m83 138-5 12m31-12-5 12m31-12-5 12" />
        </g>
      )}
      {isSnow && (
        <g fill="#76b8ed">
          <circle cx="80" cy="145" r="4" />
          <circle cx="109" cy="150" r="4" />
          <circle cx="137" cy="145" r="4" />
        </g>
      )}
    </svg>
  );
}

export function WeatherCard() {
  const [status, setStatus] = useState<WeatherStatus>("loading");
  const [weather, setWeather] = useState<CurrentWeather | null>(null);
  const [weatherError, setWeatherError] = useState("");
  const [locationName, setLocationName] = useState("");
  const [locationStatus, setLocationStatus] = useState<LocationStatus>("loading");
  const [locationError, setLocationError] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const locationControllerRef = useRef<AbortController | null>(null);
  const coordinatesRef = useRef<{ latitude: number; longitude: number } | null>(null);
  const autoStartedRef = useRef(false);
  const mountedRef = useRef(false);

  const lookupLocation = useCallback(async (latitude: number, longitude: number) => {
    locationControllerRef.current?.abort();
    const controller = new AbortController();
    locationControllerRef.current = controller;

    try {
      const response = await fetch("/api/weather/location", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latitude, longitude }),
        signal: controller.signal,
      });
      const payload: unknown = await response.json();
      if (!isRecord(payload)) {
        throw new Error("The location service returned an invalid response.");
      }
      if (!response.ok) {
        throw new Error(
          typeof payload.error === "string"
            ? payload.error
            : "Could not resolve the city and country. Please try again."
        );
      }
      if (typeof payload.location !== "string" || !payload.location.trim()) {
        throw new Error("The location service did not return a city and country.");
      }
      if (!mountedRef.current) return;
      setLocationName(payload.location);
      setLocationStatus("ready");
      setLocationError("");
    } catch (cause) {
      if (controller.signal.aborted || !mountedRef.current) return;
      setLocationStatus("error");
      setLocationError(
        cause instanceof Error
          ? cause.message
          : "Could not resolve the city and country. Please try again."
      );
    } finally {
      if (locationControllerRef.current === controller) {
        locationControllerRef.current = null;
      }
    }
  }, []);

  const loadCurrentWeather = useCallback(async (latitude: number, longitude: number) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const query = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: "temperature_2m,weather_code",
      timezone: "auto",
    });

    try {
      const response = await fetch(
        `https://api.open-meteo.com/v1/forecast?${query}`,
        { signal: controller.signal }
      );
      if (!response.ok) {
        throw new Error("Weather service is unavailable. Please try again.");
      }
      const payload: unknown = await response.json();
      const currentWeather = parseCurrentWeather(payload);
      if (!mountedRef.current) return;
      setWeather(currentWeather);
      setStatus("ready");
      setWeatherError("");
    } catch (cause) {
      if (controller.signal.aborted || !mountedRef.current) return;
      setStatus("error");
      setWeatherError(
        cause instanceof Error
          ? cause.message
          : "Could not load current weather. Please try again."
      );
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    }
  }, []);

  const requestWeather = useCallback(() => {
    controllerRef.current?.abort();
    locationControllerRef.current?.abort();
    setWeather(null);
    setWeatherError("");
    setLocationError("");
    setLocationName("");
    setLocationStatus("loading");
    if (!navigator.geolocation) {
      setStatus("error");
      setLocationStatus("error");
      setLocationError("Location is not available in this browser.");
      return;
    }

    setStatus("loading");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (mountedRef.current) {
          coordinatesRef.current = {
            latitude: coords.latitude,
            longitude: coords.longitude,
          };
          void loadCurrentWeather(coords.latitude, coords.longitude);
          void lookupLocation(coords.latitude, coords.longitude);
        }
      },
      (cause) => {
        if (!mountedRef.current) return;
        setStatus("error");
        setLocationStatus("error");
        setLocationError(
          cause.code === cause.PERMISSION_DENIED
            ? "Location access was denied. Allow it in browser settings, then try again."
            : cause.code === cause.TIMEOUT
              ? "Location lookup timed out. Please try again."
              : "Device location is unavailable. Please try again."
        );
      },
      { enableHighAccuracy: false, maximumAge: 900000, timeout: 10000 }
    );
  }, [loadCurrentWeather, lookupLocation]);

  useEffect(() => {
    mountedRef.current = true;
    if (!autoStartedRef.current) {
      autoStartedRef.current = true;
      requestWeather();
    }
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
      locationControllerRef.current?.abort();
    };
  }, [requestWeather]);

  function handleRetry() {
    const coordinates = coordinatesRef.current;
    if (status === "ready" && locationStatus === "error" && coordinates) {
      setLocationError("");
      setLocationStatus("loading");
      void lookupLocation(coordinates.latitude, coordinates.longitude);
      return;
    }
    requestWeather();
  }

  return (
    <article className="tf-weather-card" aria-label="Current local weather">
      <div className="tf-weather-top">
        <div
          className="tf-weather-temperature"
          aria-label={weather ? `${Math.round(weather.temperature)} degrees Celsius` : "Temperature unavailable"}
        >
          {weather ? Math.round(weather.temperature) : "--"}°
        </div>
        <div className="tf-weather-location">
          <strong>
            {locationName ||
              (locationStatus === "loading"
                ? "Finding your city…"
                : locationStatus === "error"
                  ? "City unavailable"
                  : "City and country")}
          </strong>
          <p>
            {weather?.summary ??
              (status === "loading"
                ? "Getting current weather…"
                : "Current weather unavailable.")}
          </p>
          {weatherError && (
            <p className="tf-weather-error" role="alert">{weatherError}</p>
          )}
          {locationError && <p className="tf-weather-location-error" role="alert">{locationError}</p>}
          {(status === "error" || locationStatus === "error") && (
            <button type="button" onClick={handleRetry} disabled={status === "loading"}>
              {status === "loading"
                ? "Locating…"
                : locationStatus === "error"
                  ? "Retry"
                  : "Try again"}
            </button>
          )}
        </div>
      </div>

      <div className="tf-weather-illustration">
        <WeatherIllustration weatherCode={weather?.weatherCode ?? 2} />
      </div>

      <small className="tf-weather-source">
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Weather by Open-Meteo
        </a>
        {" · "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          © OpenStreetMap contributors
        </a>
        {!weather && " · Coordinates are sent to these services for weather and city name."}
      </small>
    </article>
  );
}
