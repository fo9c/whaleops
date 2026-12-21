// Master timeline (30 fps, 1800 frames = 60 s). Scenes overlap by 15 frames so the
// camera push of one scene flows into the next. Change `from`/`dur` here to retime;
// cursor and camera keys inside each scene are relative to the scene start.
export const FILM_FRAMES = 1800;

export type SceneId = 'opening' | 'idea' | 'text' | 'image' | 'video' | 'remake' | 'presenter' | 'outputs' | 'end';
export type RailId = 'idea' | 'copy' | 'image' | 'video' | 'presenter' | 'outputs';

export const SCENES: Array<{id: SceneId; from: number; dur: number; rail?: RailId}> = [
  {id: 'opening', from: 0, dur: 120},
  {id: 'idea', from: 105, dur: 225, rail: 'idea'},
  {id: 'text', from: 315, dur: 240, rail: 'copy'},
  {id: 'image', from: 540, dur: 300, rail: 'image'},
  {id: 'video', from: 825, dur: 195, rail: 'video'},
  {id: 'remake', from: 1005, dur: 240, rail: 'video'},
  {id: 'presenter', from: 1230, dur: 360, rail: 'presenter'},
  {id: 'outputs', from: 1575, dur: 165, rail: 'outputs'},
  {id: 'end', from: 1725, dur: 75},
];

export const RAIL: RailId[] = ['idea', 'copy', 'image', 'video', 'presenter', 'outputs'];

export const scene = (id: SceneId) => SCENES.find((s) => s.id === id)!;

/** Scene whose caption should be visible at a global frame (switches mid-overlap). */
export const activeScene = (f: number) => {
  let cur = SCENES[0];
  for (const s of SCENES) if (f >= s.from + 7) cur = s;
  return cur;
};
