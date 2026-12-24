import { QueryClient } from '@tanstack/react-query';

// The data comes from a server on the same computer. It answers without an internet connection,
// so losing the connection must neither pause a read nor hold back a save (the default does both).
// Reads are still repeated when the connection comes back, as before.
export const queryClientInstance = new QueryClient({
	defaultOptions: {
		mutations: { networkMode: 'always' },
		queries: {
			networkMode: 'always',
			refetchOnReconnect: true,
			refetchOnWindowFocus: false,
			retry: 1,
			staleTime: 60_000,
		},
	},
});