// @pingdost/sim-client as a library: headless devices for integration tests.
export { echoPlatform, simCalls } from './calls';
export type { SimCallsOptions } from './calls';
export { SimClient } from './client';
export { simDirect, weriftDirectPlatform } from './direct';
export type { SimDirect, SimDirectOptions } from './direct';
export type { Endpoints, SimClientOptions } from './client';
export { capturingSocket, containsMarker } from './frames';
export { simGames } from './games';
export type { SimGames, SimGamesOptions } from './games';
