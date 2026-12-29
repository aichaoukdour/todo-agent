type CompletionOptions = {
  signal: AbortSignal;
};

type AgentProviderOptions<
  TGroqRequest,
  TOpenRouterRequest,
  TGroqResponse,
  TOpenRouterResponse,
> = {
  groqRequest: TGroqRequest;
  createOpenRouterRequest: (model: string) => TOpenRouterRequest;
  getGroqCompletion: (
    request: TGroqRequest,
    options: CompletionOptions
  ) => Promise<TGroqResponse>;
  getOpenRouterCompletion: (
    request: TOpenRouterRequest,
    options: CompletionOptions
  ) => Promise<TOpenRouterResponse>;
  getOpenRouterModel: () => string;
  signal: AbortSignal;
};

export function shouldFallbackToOpenRouter(error: unknown): boolean;

export function createAgentCompletion<
  TGroqRequest,
  TOpenRouterRequest,
  TGroqResponse,
  TOpenRouterResponse,
>(
  options: AgentProviderOptions<
    TGroqRequest,
    TOpenRouterRequest,
    TGroqResponse,
    TOpenRouterResponse
  >
): Promise<TGroqResponse | TOpenRouterResponse>;