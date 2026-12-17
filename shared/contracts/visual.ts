import { z } from 'zod';

import {
  VISUAL_ANIMATION_MAX_DURATION_MS,
  VISUAL_ANIMATION_MAX_FPS,
  VISUAL_ANIMATION_MAX_FRAMES,
  VISUAL_ANIMATION_MAX_KEYFRAMES,
  VISUAL_ANIMATION_MAX_TRACKS,
  VISUAL_ANIMATION_MIN_DURATION_MS,
  VISUAL_ANIMATION_MIN_FPS,
  VISUAL_CAPTION_MAX_CHARS,
  VISUAL_SVG_MAX_CHARS,
} from './visual-constants';
export * from './visual-constants';
const VisualKeyframeSchema = z.strictObject({
  /** Where in the clip this keyframe sits: 0 is the start, 1 the end. */
  at: z.number().min(0).max(1),
  x: z.number().min(-480).max(480).optional(),
  y: z.number().min(-270).max(270).optional(),
  scale: z.number().min(0.1).max(4).optional(),
  rotate: z.number().min(-360).max(360).optional(),
  opacity: z.number().min(0).max(1).optional(),
});

const VisualTrackSchema = z.strictObject({
  /** An `id` that already exists in the sanitized SVG. */
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z_][A-Za-z0-9_.:-]*$/, 'معرّف العنصر غير صالح'),
  keyframes: z
    .array(VisualKeyframeSchema)
    .min(2)
    .max(VISUAL_ANIMATION_MAX_KEYFRAMES, 'عدد الإطارات المفتاحية كبير جداً'),
});

export const VisualAnimationSchema = z
  .strictObject({
    durationMs: z
      .number()
      .int()
      .min(VISUAL_ANIMATION_MIN_DURATION_MS, 'المدة قصيرة جداً')
      .max(VISUAL_ANIMATION_MAX_DURATION_MS, 'المدة طويلة جداً'),
    fps: z
      .number()
      .int()
      .min(VISUAL_ANIMATION_MIN_FPS, 'معدل الإطارات منخفض جداً')
      .max(VISUAL_ANIMATION_MAX_FPS, 'معدل الإطارات مرتفع جداً'),
    tracks: z.array(VisualTrackSchema).min(1).max(VISUAL_ANIMATION_MAX_TRACKS),
  })
  .superRefine((value, ctx) => {
    const frames = Math.round((value.durationMs / 1000) * value.fps);
    if (frames > VISUAL_ANIMATION_MAX_FRAMES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'الرسم المتحرك طويل جداً',
        path: ['durationMs'],
      });
    }
  });

export type VisualAnimation = z.infer<typeof VisualAnimationSchema>;

export const VisualSpecSchema = z.strictObject({
  /** Sanitized on the server before it reaches any client or the stored row. */
  svg: z.string().min(1, 'الرسم فارغ').max(VISUAL_SVG_MAX_CHARS, 'الرسم طويل جداً'),
  caption: z.string().trim().max(VISUAL_CAPTION_MAX_CHARS, 'الوصف طويل جداً').optional(),
});

export type VisualSpec = z.infer<typeof VisualSpecSchema>;

/**
 * The drawing a turn may ask the origin to render: the still spec plus optional
 * motion. It is deliberately outside the generated app contract — the still
 * `VisualSpec` is what both clients decode, and motion only ever travels to the
 * render queue, never into a stored message the Kotlin side reads.
 */
export const VisualRenderSpecSchema = VisualSpecSchema.extend({
  animation: VisualAnimationSchema.optional(),
}).strict();

export type VisualRenderSpec = z.infer<typeof VisualRenderSpecSchema>;
