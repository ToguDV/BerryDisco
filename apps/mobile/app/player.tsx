import { NowPlaying } from '@/features/player/presentation/NowPlaying';

/**
 * `/player`: the full-screen transport. The root layout presents it as a full-screen route with
 * `slide_from_bottom`, so it covers both bars and there is no tab bar underneath it.
 */
export default function PlayerRoute() {
  return <NowPlaying />;
}
