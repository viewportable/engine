import { z } from 'zod';
import { isOriginRelativeProjectRoute } from './project-route.js';

export const CONFIG_COMPATIBILITY = { 1: '0.1.0-rc.1' } as const;
export const CONFIG_VERSION = 1;
export const CONFIG_SCHEMA_URL =
  'https://github.com/viewportable/engine/releases/download/v0.1.0-rc.1/viewportable.config.v1.schema.json';

const horizontalOverflowSuppressionSchema = z
  .object({
    type: z.literal('horizontal-overflow'),
    selector: z.string().min(1),
    side: z.enum(['right', 'left']).optional(),
  })
  .strict();

const fixedElementCollisionSuppressionSchema = z
  .object({
    type: z.literal('fixed-element-collision'),
    selector: z.string().min(1),
    otherSelector: z.string().min(1),
  })
  .strict();

const fixedContentOcclusionSuppressionSchema = z
  .object({
    type: z.literal('fixed-content-occlusion'),
    selector: z.string().min(1),
    targetSelector: z.string().min(1),
  })
  .strict();

const wrappingSuppressionSchema = z
  .object({
    type: z.literal('wrapping'),
    selector: z.string().min(1),
    parentSelector: z.string().min(1).optional(),
  })
  .strict();

export const suppressionRuleSchema = z.discriminatedUnion('type', [
  horizontalOverflowSuppressionSchema,
  fixedElementCollisionSuppressionSchema,
  fixedContentOcclusionSuppressionSchema,
  wrappingSuppressionSchema,
]);

const projectRouteSchema = z.string().min(1).refine(isOriginRelativeProjectRoute, {
  message: 'route must be an origin-relative path beginning with one /',
});

const projectRoutesSchema = z
  .array(projectRouteSchema)
  .min(1)
  .refine((routes) => new Set(routes).size === routes.length, {
    message: 'routes must not contain duplicates',
  });

const routeDiscoveryFileSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      !value.startsWith('/') &&
      !value.startsWith('./') &&
      !value.endsWith('/') &&
      !value.includes('\\') &&
      !value.includes('//') &&
      !value.split('/').includes('..'),
    {
      message:
        'route discovery file must be a normalized repo-relative file path without ./, .., //, trailing /, or backslashes',
    },
  );

const nextJsDistDirSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      !value.startsWith('/') &&
      !value.startsWith('./') &&
      !value.endsWith('/') &&
      !value.includes('\\') &&
      !value.includes('//') &&
      !value.split('/').includes('..'),
    {
      message:
        'Next.js distDir must be a normalized repo-relative directory without ./, .., //, trailing /, or backslashes',
    },
  );

const nextJsRouteDiscoverySchema = z
  .object({
    distDir: nextJsDistDirSchema,
  })
  .strict();

const routeDiscoverySchema = z
  .object({
    files: z.array(routeDiscoveryFileSchema).min(1).optional(),
    sitemaps: z.array(projectRouteSchema).min(1).optional(),
    nextjs: z.array(nextJsRouteDiscoverySchema).min(1).optional(),
  })
  .strict()
  .refine(
    (value) =>
      (value.files?.length ?? 0) + (value.sitemaps?.length ?? 0) + (value.nextjs?.length ?? 0) > 0,
    {
      message: 'routeDiscovery requires at least one file, sitemap, or Next.js manifest source',
    },
  );

const routeImpactPathSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      !value.startsWith('/') &&
      !value.startsWith('./') &&
      !value.includes('\\') &&
      !value.includes('//') &&
      !value.split('/').includes('..'),
    {
      message:
        'impact path must be a normalized repo-relative file or directory prefix without ./, .., //, or backslashes',
    },
  );

const routeImpactRuleSchema = z
  .object({
    paths: z.array(routeImpactPathSchema).min(1),
    routes: z.union([z.literal('all'), z.array(projectRouteSchema).min(1)]),
  })
  .strict();

export const viewportableConfigSchema = z
  .object({
    configVersion: z.literal(CONFIG_VERSION).default(CONFIG_VERSION),
    $schema: z.string().min(1).optional(),
    url: z.url().optional(),
    baseline: z
      .object({
        directory: z.string().min(1),
        state: z
          .string()
          .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/)
          .optional(),
      })
      .strict()
      .optional(),
    widths: z.array(z.number().int().positive()).min(1).optional(),
    height: z.number().int().positive().optional(),
    out: z.string().min(1).optional(),
    boundary: z.boolean().optional(),
    timeout: z.number().int().positive().optional(),
    wait: z.number().int().nonnegative().optional(),
    readySelector: z.string().min(1).optional(),
    routes: projectRoutesSchema.optional(),
    routeDiscovery: routeDiscoverySchema.optional(),
    routeImpact: z.array(routeImpactRuleSchema).min(1).optional(),
    ignore: z.array(suppressionRuleSchema).default([]),
  })
  .strict()
  .superRefine((config, context) => {
    if (!config.routeImpact) return;

    if (!config.routes && !config.routeDiscovery) {
      context.addIssue({
        code: 'custom',
        path: ['routeImpact'],
        message: 'routeImpact requires routes or routeDiscovery',
      });
      return;
    }

    if (config.routeDiscovery) return;

    const configuredRoutes = new Set(config.routes ?? []);
    for (const [ruleIndex, rule] of config.routeImpact.entries()) {
      if (rule.routes === 'all') continue;

      for (const route of rule.routes) {
        if (configuredRoutes.has(route)) continue;

        context.addIssue({
          code: 'custom',
          path: ['routeImpact', ruleIndex, 'routes'],
          message: `routeImpact references unconfigured route: ${route}`,
        });
      }
    }
  });

export type SuppressionRule = z.infer<typeof suppressionRuleSchema>;
export type RouteImpactRule = z.infer<typeof routeImpactRuleSchema>;
export type RouteDiscoveryConfig = z.infer<typeof routeDiscoverySchema>;
export type ViewportableConfig = z.infer<typeof viewportableConfigSchema>;

export type ViewportableConfigInput = z.input<typeof viewportableConfigSchema>;

export function validateConfig(input: unknown): ViewportableConfig {
  if (input && typeof input === 'object' && 'configVersion' in input) {
    const version = input.configVersion;
    if (version !== undefined && version !== CONFIG_VERSION) {
      throw new Error(
        `Unsupported configVersion ${JSON.stringify(version)}; supported versions: 1 (introduced in ${CONFIG_COMPATIBILITY[1]}). Check release documentation for compatibility.`,
      );
    }
  }
  const result = viewportableConfigSchema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(details);
  }
  return result.data;
}

export function defineConfig(config: ViewportableConfigInput): ViewportableConfig {
  return validateConfig(config);
}
