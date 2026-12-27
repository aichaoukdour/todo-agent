"use client";

import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields } from "better-auth/client/plugins";
import type { authOptions } from "./auth";

export const authClient = createAuthClient({
  plugins: [inferAdditionalFields<typeof authOptions>()],
});
