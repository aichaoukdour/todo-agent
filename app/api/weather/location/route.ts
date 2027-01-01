import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "../../../../lib/session";

export const dynamic = "force-dynamic";

const Coordinates = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
}).strict();

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MIN_LOOKUP_INTERVAL_MS = 1100;
const placeCache = new Map<string, { location: string; expiresAt: number }>();
let nextLookupAt = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readLocation(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  const address = payload.address;
  if (!isRecord(address)) return null;

  const locality = ["city", "town", "village", "municipality", "hamlet"]
    .map((key) => address[key])
    .find((value): value is string => typeof value === "string" && value.length > 0);
  const country = "country" in address ? address.country : undefined;
  if (!locality || typeof country !== "string" || !country) return null;
  return `${locality}, ${country}`;
}

export async function POST(request: Request) {
  let user;
  try {
    user = await getSessionUser();
  } catch {
    return NextResponse.json(
      { error: "Could not verify your session. Please try again." },
      { status: 500 }
    );
  }
  if (!user) {
    return NextResponse.json(
      { error: "Sign in to look up your city." },
      { status: 401 }
    );
  }

  let coordinates: z.infer<typeof Coordinates>;
  try {
    coordinates = Coordinates.parse(await request.json());
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Valid coordinates are required." },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: "Could not read the location request." },
      { status: 400 }
    );
  }

  const latitude = Number(coordinates.latitude.toFixed(2));
  const longitude = Number(coordinates.longitude.toFixed(2));
  const reverseGeocodingUrl =
    process.env.WEATHER_GEOCODER_REVERSE_URL ??
    "https://nominatim.openstreetmap.org/reverse";
  const cacheKey = `${reverseGeocodingUrl}|${latitude},${longitude}`;
  const cached = placeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json({ location: cached.location });
  }
  if (cached) placeCache.delete(cacheKey);

  let url: URL;
  try {
    url = new URL(reverseGeocodingUrl);
  } catch {
    return NextResponse.json(
      { error: "The city lookup service is misconfigured." },
      { status: 500 }
    );
  }
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", String(latitude));
  url.searchParams.set("lon", String(longitude));
  url.searchParams.set("zoom", "10");
  url.searchParams.set("addressdetails", "1");

  const now = Date.now();
  if (now < nextLookupAt) {
    return NextResponse.json(
      { error: "City lookup is busy. Please retry in a moment." },
      { status: 429, headers: { "Retry-After": "1" } }
    );
  }
  nextLookupAt = now + MIN_LOOKUP_INTERVAL_MS;

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        "User-Agent":
          "todo-agent-weather/0.1 (https://github.com/aichaoukdour/todo-agent)",
        "Accept-Language": "en",
      },
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return NextResponse.json(
      { error: "Could not look up the city and country. Please try again." },
      { status: 502 }
    );
  }

  if (!response.ok) {
    return NextResponse.json(
      { error: "Could not look up the city and country. Please try again." },
      { status: 502 }
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return NextResponse.json(
      { error: "The location service returned an invalid response." },
      { status: 502 }
    );
  }

  const location = readLocation(payload);
  if (!location) {
    return NextResponse.json(
      { error: "The city and country could not be determined for this location." },
      { status: 404 }
    );
  }

  if (placeCache.size >= 500) placeCache.clear();
  placeCache.set(cacheKey, {
    location,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  return NextResponse.json({ location });
}
