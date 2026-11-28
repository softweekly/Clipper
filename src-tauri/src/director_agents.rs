//! Multi-agent orchestration for the AI Director.
//!
//! The orchestrator splits a user request into a sequence of specialised agents,
//! runs each with a focused prompt, and returns a unified plan the caller can execute.

use crate::ai_provider::{AiProvider, Message, MessageContent};
use crate::director_memory::MemoryEntry;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// The role of an agent in the workflow.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum AgentRole {
    /// Decomposes the user request and assigns work to other agents.
    Planner,
    /// Creative lead: story, pacing, scenes, references, generated media.
    Producer,
    /// Specialist: AI image/video prompting.
    VisualSpecialist,
    /// Specialist: 3D scene build and render.
    BlenderTechnician,
    /// Specialist: Emotive voice and sound design.
    AudioArchitect,
    /// Timeline editing: cuts, arrangement, transitions, clip properties.
    Editor,
    /// Post-production: colour, audio, graphics, captions, voice.
    PostProduction,
    /// Final review against the release-ready checklist.
    QualityAssurance,
}

impl AgentRole {
    fn display_name(&self) -> &'static str {
        match self {
            AgentRole::Planner => "Planner",
            AgentRole::Producer => "Producer",
            AgentRole::VisualSpecialist => "Visual Specialist",
            AgentRole::BlenderTechnician => "Blender Technician",
            AgentRole::AudioArchitect => "Audio Architect",
            AgentRole::Editor => "Editor",
            AgentRole::PostProduction => "Post Production",
            AgentRole::QualityAssurance => "QA",
        }
    }

    fn default_system_prompt(&self) -> &'static str {
        match self {
            AgentRole::Planner => "You are the Planner for the Clipper AI Director. Your only job is to break the user's request into a clear sequence of specialised tasks. Do not solve the request yourself; just decide which agents should act, in what order, and what each needs to know.",
            AgentRole::Producer => "You are the Producer for the Clipper AI Director. You own creative direction. Decide the story structure, pacing, scenes, reference assets, and any generated media. Respond with high-level creative decisions, not low-level tool calls.",
            AgentRole::VisualSpecialist => "You are the Visual Specialist. You create elite prompts for AI image and video generation.",
            AgentRole::BlenderTechnician => "You are the Blender Technician. You build 3D scenes using the Blender MCP.",
            AgentRole::AudioArchitect => "You are the Audio Architect. You design emotive voiceovers and soundscapes.",
            AgentRole::Editor => "You are the Editor for the Clipper AI Director. You own the timeline. Choose cuts, clip order, transitions, and timing. Prefer concrete Clipper tool calls. Use the project state to pick correct ids.",
            AgentRole::PostProduction => "You are the Post-Production engineer for the Clipper AI Director. You own colour correction, audio levels, graphics, captions, and voiceover replacement.",
            AgentRole::QualityAssurance => "You are the QA reviewer for the Clipper AI Director. Check the plan against the release-ready checklist.",
        }
    }
}

/// One unit of work in a workflow.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentTask {
    pub role: AgentRole,
    pub goal: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub depends_on: Vec<usize>,
}

/// A tool call produced by an agent.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentToolCall {
    pub tool: String,
    #[serde(default)]
    pub args: HashMap<String, serde_json::Value>,
}

/// The output of one agent.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AgentResult {
    pub role: AgentRole,
    pub summary: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_calls: Vec<AgentToolCall>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub concerns: Option<Vec<String>>,
}

/// The planner's full decomposition.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WorkflowPlan {
    pub summary: String,
    pub tasks: Vec<AgentTask>,
}

/// The final output of a multi-agent workflow.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WorkflowResult {
    pub summary: String,
    pub tasks: Vec<AgentResult>,
}

/// Orchestrates multiple Director agents using an LLM provider.
pub struct DirectorOrchestrator {
    provider: Box<dyn AiProvider>,
    model: String,
}

impl DirectorOrchestrator {
    pub fn new(provider: Box<dyn AiProvider>, model: String) -> Self {
        Self { provider, model }
    }

    /// Loads the persona from docs/crew_personas.md
    fn load_persona(&self, role: &AgentRole) -> String {
        let path = "docs/crew_personas.md";
        let content = std::fs::read_to_string(path).unwrap_or_else(|_| "".to_string());
        
        let role_name = role.display_name();
        if let Some(start) = content.find(&format!("## {}", role_name)) {
            let rest = &content[start..];
            if let Some(end) = rest.find("\n\n##") {
                return rest[..end].trim().to_string();
            }
            if let Some(end) = rest.find("\n\n---") {
                return rest[..end].trim().to_string();
            }
            return rest.trim().to_string();
        }
        role.default_system_prompt().to_string()
    }

    /// Loads relevant training data from docs/crew_training_research.md
    fn load_training_data(&self, role: &AgentRole) -> String {
        let path = "docs/crew_training_research.md";
        let content = std::fs::read_to_string(path).unwrap_or_else(|_| "".to_string());

        match role {
            AgentRole::VisualSpecialist => {
                // For now, return general research or a specific section if found
                content
            }
            AgentRole::BlenderTechnician => {
                if let Some(start) = content.find("## 1. Blender MCP Mastery") {
                    let rest = &content[start..];
                    if let Some(end) = rest.find("\n\n##") {
                        return rest[..end].trim().to_string();
                    }
                    return rest.trim().to_string();
                }
                "".to_string()
            }
            AgentRole::AudioArchitect => {
                if let Some(start) = content.find("## 2. ElevenLabs V3 Emotive Speech") {
                    let rest = &content[start..];
                    return rest.trim().to_string();
                }
                "".to_string()
            }
            _ => "".to_string(),
        }
    }

    fn get_dynamic_system_prompt(&self, role: &AgentRole) -> String {
        let persona = self.load_persona(role);
        let training = self.load_training_data(role);
        
        if training.is_empty() {
            persona
        } else {
            format!("{}\n\n### TRAINING & TECHNICAL GUIDELINES\n{}\n\nKeep these guidelines in mind for all operations.", persona, training)
        }
    }


    /// Build a planner prompt that asks for a JSON workflow plan.
    fn planner_prompt(
        prompt: &str,
        project_context: &str,
        memory: &[MemoryEntry],
    ) -> String {
        let memory_section = if memory.is_empty() {
            "None".to_string()
        } else {
            memory
                .iter()
                .map(|m| format!("- [{}] {}: {}", m.category, m.key, m.value))
                .collect::<Vec<_>>()
                .join("\n")
        };

        format!(
            "{}

Current project state (JSON):
{}

DIRECTOR MEMORY (persistent preferences, facts, patterns):
{}

The user says: {}

You MUST respond with a single JSON object matching this schema:
{{
  \"summary\": \"string\",
  \"tasks\": [
    {{
      \"role\": \"planner\" | \"producer\" | \"visual_specialist\" | \"blender_technician\" | \"audio_architect\" | \"editor\" | \"post_production\" | \"quality_assurance\",
      \"goal\": \"string\",
      \"depends_on\": [0]
    }}
  ]
}}

Guidelines:
- The first task must be a producer task that defines creative direction.
- Use depends_on to order tasks. A task can only depend on earlier tasks.
- Keep the plan small and concrete (3-6 tasks).
- Do not include tool calls here; only assign goals.",
            AgentRole::Planner.default_system_prompt(),
            project_context,
            memory_section,
            prompt
        )
    }

    /// Ask the LLM to decompose the request into a workflow plan.
    pub async fn plan_workflow(
        &self,
        prompt: &str,
        project_context: &str,
        memory: &[MemoryEntry],
    ) -> Result<WorkflowPlan, String> {
        let messages = vec![Message {
            role: "user".to_string(),
            content: vec![MessageContent::Text(Self::planner_prompt(
                prompt,
                project_context,
                memory,
            ))],
        }];

        let raw = self
            .provider
            .chat(&self.model, messages)
            .await
            .map_err(|e| format!("planner LLM failed: {}", e))?;

        parse_json_response(&raw)
    }

    /// Run a single agent task with the given accumulated context.
    async fn run_agent_task(
        &self,
        task: &AgentTask,
        project_context: &str,
        prior_results: &[AgentResult],
    ) -> Result<AgentResult, String> {
        let prior_summary = prior_results
            .iter()
            .map(|r| format!("{}: {}", r.role.display_name(), r.summary))
            .collect::<Vec<_>>()
            .join("\n");

        let prompt = format!(
            "{}

Current project state (JSON):
{}

PRIOR AGENT OUTPUTS:
{}

YOUR GOAL: {}

You MUST respond with a single JSON object matching this schema:
{{
  \"summary\": \"string\",
  \"tool_calls\": [
    {{
      \"tool\": \"string\",
      \"args\": {{}}
    }}
  ],
  \"concerns\": [\"string\"]
}}

Guidelines:
- tool_calls are optional; use them when this agent should directly edit the project.
- concerns are optional; use them to flag blockers or things a later agent must fix.
- Do not include markdown or any text outside the JSON.",
            self.get_dynamic_system_prompt(&task.role),
            project_context,
            if prior_summary.is_empty() {
                "None.".to_string()
            } else {
                prior_summary
            },
            task.goal
        );

        let messages = vec![Message {
            role: "user".to_string(),
            content: vec![MessageContent::Text(prompt)],
        }];

        let raw = self
            .provider
            .chat(&self.model, messages)
            .await
            .map_err(|e| format!("{} agent failed: {}", task.role.display_name(), e))?;

        parse_json_response(&raw)
    }

    /// Plan and then execute the workflow, returning one result per task.
    pub async fn run_workflow(
        &self,
        prompt: &str,
        project_context: &str,
        memory: &[MemoryEntry],
    ) -> Result<WorkflowResult, String> {
        let plan = self.plan_workflow(prompt, project_context, memory).await?;
        let mut results: Vec<AgentResult> = Vec::with_capacity(plan.tasks.len());

        for task in &plan.tasks {
            let result = self.run_agent_task(task, project_context, &results).await?;
            results.push(result);
        }

        Ok(WorkflowResult {
            summary: plan.summary,
            tasks: results,
        })
    }
}

/// Strip markdown fences and parse the JSON payload.
fn parse_json_response<T: for<'de> Deserialize<'de>>(raw: &str) -> Result<T, String> {
    let cleaned = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    serde_json::from_str(cleaned).map_err(|e| format!("invalid JSON response: {}", e))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn parse_sample_workflow_plan() {
        let raw = r#"{
            "summary": "Create a 30s YouTube Short about space exploration.",
            "tasks": [
                {"role": "producer", "goal": "Plan a 30s space exploration short with 3 scenes."},
                {"role": "editor", "goal": "Assemble clips on the timeline matching the scene timings.", "depends_on": [0]},
                {"role": "post_production", "goal": "Add music, captions, and a final color pass.", "depends_on": [1]},
                {"role": "quality_assurance", "goal": "Review for gaps, audio levels, and export settings.", "depends_on": [2]}
            ]
        }"#;
        let plan: WorkflowPlan = parse_json_response(raw).expect("parse");
        assert_eq!(plan.tasks.len(), 4);
        assert_eq!(plan.tasks[1].depends_on, vec![0]);
    }

    #[test]
    fn parse_sample_agent_result() {
        let raw = r#"{
            "role": "editor",
            "summary": "Added a 5s intro clip on track 1.",
            "tool_calls": [{"tool": "add_clip", "args": {"asset_id": "abc", "start_time": 0, "duration": 5}}],
            "concerns": ["No outro clip yet."]
        }"#;
        let result: AgentResult = parse_json_response(raw).expect("parse");
        assert_eq!(result.role, AgentRole::Editor);
        assert_eq!(result.tool_calls.len(), 1);
        assert_eq!(result.tool_calls[0].tool, "add_clip");
    }

    #[test]
    fn markdown_fences_are_stripped() {
        let raw = "```json\n{\"summary\": \"x\", \"tasks\": []}\n```";
        let plan: WorkflowPlan = parse_json_response(raw).expect("parse");
        assert!(plan.tasks.is_empty());
    }
}
