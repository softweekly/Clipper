import { executeTool } from "../services/toolRegistry.ts";
import type { ToolArgumentValue } from "../lib/toolSchema.ts";

export interface BlueprintStep {
  tool: string;
  args: Record<string, ToolArgumentValue>;
  notes?: string | null;
}

export interface ReferenceAsset {
  id: string;
  name?: string | null;
  path?: string | null;
  description: string;
}

export interface BlueprintScene {
  id: string;
  start_time: number;
  end_time: number;
  description: string;
  reference_ids: string[];
  steps: BlueprintStep[];
}

export interface ProjectBlueprint {
  title: string;
  audio_path?: string | null;
  duration: number;
  global_style?: string | null;
  references: ReferenceAsset[];
  scenes: BlueprintScene[];
}

export interface BlueprintExecutionResult {
  sceneId: string;
  stepIndex: number;
  tool: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

/**
 * Execute every step in a blueprint using the shared tool registry.
 *
 * Steps are run sequentially so failures can be reported per scene. The caller
 * supplies the same tool context the AI Director normally uses (fal settings,
 * selected clip, etc.).
 */
export async function executeBlueprint(
  blueprint: ProjectBlueprint,
  context: {
    selectedClipId?: string | null;
    fal: {
      enabled: boolean;
      videoModel: string;
      imageModel: string;
      imageToVideoModel: string;
      defaultDuration: number;
      enhancePrompt: boolean;
    };
    confirm?: (message: string) => boolean;
  },
): Promise<BlueprintExecutionResult[]> {
  const results: BlueprintExecutionResult[] = [];

  for (const scene of blueprint.scenes) {
    for (let i = 0; i < scene.steps.length; i++) {
      const step = scene.steps[i];
      const outcome = await executeTool(step.tool, step.args, {
        selectedClipId: context.selectedClipId,
        // Blueprint steps are Director work, not user work.
        actor: "director",
        fal: context.fal,
        confirm: context.confirm,
      });

      results.push({
        sceneId: scene.id,
        stepIndex: i,
        tool: step.tool,
        ok: outcome.ok,
        result: outcome.ok ? outcome.result : undefined,
        error: outcome.ok ? undefined : outcome.error,
      });
    }
  }

  return results;
}
