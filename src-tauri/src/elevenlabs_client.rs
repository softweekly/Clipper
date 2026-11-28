//! ElevenLabs integration: account voices, name-based resolution, text-to-speech,
//! and (as a fallback) speech-to-text.
//!
//! Voices are addressed by their **common name** ("Kevin", "Rachel") rather than
//! the opaque `voice_id`, because that is how people talk about them. The
//! resolution rules live in [`resolve_voice`] and are unit-tested without network
//! access.

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::error::Error;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const ELEVENLABS_API_BASE: &str = "https://api.elevenlabs.io/v1";
const CREDENTIAL_SERVICE: &str = "clipper";
const CREDENTIAL_USER: &str = "elevenlabs_api_key";

/// Default model: highest quality multi-language v2.
pub const DEFAULT_MODEL: &str = "eleven_multilingual_v2";
/// Model used for speech-to-text when Whisper is unavailable.
pub const DEFAULT_STT_MODEL: &str = "scribe_v1";
/// Model used for speech-to-speech (voice replacement).
pub const DEFAULT_STS_MODEL: &str = "eleven_multilingual_sts_v2";

/// How long a fetched voice list stays fresh.
const VOICE_CACHE_TTL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Voice {
    pub voice_id: String,
    pub name: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub preview_url: Option<String>,
    #[serde(default)]
    pub labels: serde_json::Value,
}

/// One entry as ElevenLabs sends it: every field is optional.
///
/// A single odd entry used to fail the whole list ("missing field `voice_id` at
/// line 1 column 4520"), which is a terrible failure mode — you cannot pick a
/// voice at all because one of them is malformed. Entries without an id are
/// dropped instead, and a nameless one falls back to its id.
#[derive(Debug, Deserialize)]
struct RawVoice {
    #[serde(default)]
    voice_id: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    preview_url: Option<String>,
    #[serde(default)]
    labels: serde_json::Value,
}

impl RawVoice {
    fn into_voice(self) -> Option<Voice> {
        let voice_id = self.voice_id.unwrap_or_default().trim().to_string();
        if voice_id.is_empty() {
            return None;
        }
        let name = self.name.unwrap_or_default().trim().to_string();
        Some(Voice {
            name: if name.is_empty() {
                voice_id.clone()
            } else {
                name
            },
            voice_id,
            category: self.category.unwrap_or_default(),
            description: self.description,
            preview_url: self.preview_url,
            labels: self.labels,
        })
    }
}

#[derive(Debug, Deserialize)]
struct VoicesResponse {
    #[serde(default)]
    voices: Vec<RawVoice>,
}

/// Parse a `/voices` payload, skipping entries that cannot be used.
///
/// Pure so the tolerant behaviour is testable without a network round trip.
fn parse_voices(body: &str) -> Result<Vec<Voice>, String> {
    let parsed: VoicesResponse = serde_json::from_str(body).map_err(|error| {
        // Show where the payload went wrong: the response is long and the
        // parser only names a byte offset.
        let snippet: String = body.chars().take(160).collect();
        format!(
            "could not parse the ElevenLabs voice list: {} (response starts: {})",
            error, snippet
        )
    })?;

    let received = parsed.voices.len();
    let voices: Vec<Voice> = parsed
        .voices
        .into_iter()
        .filter_map(RawVoice::into_voice)
        .collect();

    if voices.is_empty() && received > 0 {
        return Err(format!(
            "ElevenLabs returned {} voice(s) but none had a usable voice_id",
            received
        ));
    }

    Ok(voices)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceSettings {
    pub stability: f64,
    pub similarity_boost: f64,
    pub style: f64,
    pub use_speaker_boost: bool,
}

impl Default for VoiceSettings {
    fn default() -> Self {
        Self {
            stability: 0.5,
            similarity_boost: 0.75,
            style: 0.0,
            use_speaker_boost: true,
        }
    }
}

impl VoiceSettings {
    fn clamped(&self) -> Self {
        Self {
            stability: self.stability.clamp(0.0, 1.0),
            similarity_boost: self.similarity_boost.clamp(0.0, 1.0),
            style: self.style.clamp(0.0, 1.0),
            use_speaker_boost: self.use_speaker_boost,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedVoiceover {
    pub path: String,
    pub voice_id: String,
    pub voice_name: String,
    pub model_id: String,
}

/// A clip whose audio has been converted to a cloned voice.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceReplacement {
    pub path: String,
    pub voice_id: String,
    pub voice_name: String,
    pub model_id: String,
    /// Target duration in seconds (the source clip's duration).
    pub duration: f64,
}

#[derive(Debug, Deserialize)]
struct CloneVoiceResponse {
    #[serde(alias = "voiceId")]
    voice_id: String,
}

/// Parse the `/voices/add` response into a voice id.
pub fn parse_clone_response(body: &str) -> Result<String, String> {
    let parsed: CloneVoiceResponse = serde_json::from_str(body)
        .map_err(|e| format!("could not parse the cloned voice response: {}", e))?;
    let voice_id = parsed.voice_id.trim().to_string();
    if voice_id.is_empty() {
        return Err("ElevenLabs returned an empty voice id".to_string());
    }
    Ok(voice_id)
}

// ---------------------------------------------------------------------------
// Credentials
// ---------------------------------------------------------------------------

pub fn get_api_key() -> Result<String, Box<dyn Error + Send + Sync>> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(CREDENTIAL_SERVICE, CREDENTIAL_USER)?;
        match entry.get_password() {
            Ok(key) => Ok(key),
            Err(keyring::Error::NoEntry) => Err("ElevenLabs API key not configured".into()),
            Err(e) => Err(format!("failed to read ElevenLabs API key: {}", e).into()),
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("secure credential storage is not supported on this platform".into())
    }
}

pub fn set_api_key(key: &str) -> Result<(), Box<dyn Error + Send + Sync>> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(CREDENTIAL_SERVICE, CREDENTIAL_USER)?;
        entry.set_password(key)?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("secure credential storage is not supported on this platform".into())
    }
}

pub fn delete_api_key() -> Result<(), Box<dyn Error + Send + Sync>> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(CREDENTIAL_SERVICE, CREDENTIAL_USER)?;
        entry.delete_password()?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("secure credential storage is not supported on this platform".into())
    }
}

// ---------------------------------------------------------------------------
// Name resolution
// ---------------------------------------------------------------------------

fn normalize(value: &str) -> String {
    value
        .trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Voice names in ElevenLabs often look like `Kevin - Warm, Friendly`; people
/// refer to them as just "Kevin".
fn base_name(name: &str) -> String {
    name.split(" - ").next().unwrap_or(name).trim().to_string()
}

fn score_voice(voice: &Voice, query: &str) -> i32 {
    let name = normalize(&voice.name);
    let base = normalize(&base_name(&voice.name));
    let q = query;

    let mut score = 0;
    if base == q {
        score += 100;
    } else if name == q {
        score += 95;
    } else if base.starts_with(q) {
        score += 80;
    } else if name.starts_with(q) {
        score += 70;
    } else if base.split_whitespace().any(|word| word == q) {
        score += 65;
    } else if name.contains(q) {
        score += 50;
    }

    if score > 0 {
        // Prefer the public/premade library when names collide, then the shorter
        // (closer) name.
        if normalize(&voice.category) == "premade" {
            score += 5;
        }
        if voice.category.is_empty() {
            score += 1;
        }
    }
    score
}

/// Find a voice by common name, with the voice id accepted as an exact match.
///
/// Matching is case-insensitive and tolerates ElevenLabs' `Name - description`
/// form, so `"Kevin"` finds `"Kevin - Warm, Friendly"`.
pub fn resolve_voice(voices: &[Voice], query: &str) -> Result<Voice, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Err("a voice name (for example \"Kevin\") or voice id is required".to_string());
    }
    if voices.is_empty() {
        return Err("no voices are available on this ElevenLabs account".to_string());
    }

    if let Some(exact) = voices
        .iter()
        .find(|voice| voice.voice_id.eq_ignore_ascii_case(trimmed))
    {
        return Ok(exact.clone());
    }

    let needle = normalize(trimmed);
    let mut scored: Vec<(i32, &Voice)> = voices
        .iter()
        .map(|voice| (score_voice(voice, &needle), voice))
        .filter(|(score, _)| *score > 0)
        .collect();

    if scored.is_empty() {
        let mut available: Vec<String> = voices
            .iter()
            .map(|voice| base_name(&voice.name))
            .collect();
        available.sort();
        available.dedup();
        available.truncate(20);
        return Err(format!(
            "no voice matches \"{}\". Available voices: {}",
            trimmed,
            available.join(", ")
        ));
    }

    scored.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.name.len().cmp(&b.1.name.len()))
            .then_with(|| a.1.name.cmp(&b.1.name))
    });

    let best = scored.remove(0).1;
    let runner_up = scored
        .first()
        .filter(|(score, _)| *score == score_voice(best, &needle));

    if let Some((_, other)) = runner_up {
        // Ambiguous, but we still pick the closest match and let the caller know.
        eprintln!(
            "ElevenLabs voice \"{}\" is ambiguous (also matches \"{}\"); using \"{}\"",
            trimmed, other.name, best.name
        );
    }

    Ok(best.clone())
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

pub struct ElevenLabsClient {
    client: reqwest::Client,
    api_key: String,
}

fn response_error(status: reqwest::StatusCode, body: &str) -> String {
    // ElevenLabs returns {"detail": {"message": "..."}} for most failures.
    let detail = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|value| {
            value
                .get("detail")
                .and_then(|detail| {
                    detail
                        .get("message")
                        .and_then(|message| message.as_str())
                        .or_else(|| detail.as_str())
                })
                .map(|message| message.to_string())
        })
        .unwrap_or_else(|| body.trim().chars().take(300).collect());

    if status.as_u16() == 401 {
        format!("ElevenLabs rejected the API key (401). Check it in Settings. {}", detail)
    } else {
        format!("ElevenLabs request failed ({}): {}", status, detail)
    }
}

/// Parse a `/voices/{id}/settings` payload.
///
/// The API also sends `speed` and friends; unknown keys are ignored and missing
/// ones fall back to the same defaults the rest of the app uses.
pub fn parse_voice_settings(body: &str) -> Result<VoiceSettings, String> {
    let value: serde_json::Value = serde_json::from_str(body)
        .map_err(|e| format!("could not parse the voice settings: {}", e))?;
    let number = |key: &str, fallback: f64| {
        value
            .get(key)
            .and_then(|entry| entry.as_f64())
            .unwrap_or(fallback)
    };
    Ok(VoiceSettings {
        stability: number("stability", 0.5),
        similarity_boost: number("similarity_boost", 0.75),
        style: number("style", 0.0),
        use_speaker_boost: value
            .get("use_speaker_boost")
            .and_then(|entry| entry.as_bool())
            .unwrap_or(true),
    }
    .clamped())
}

/// Request body for text-to-speech.
///
/// `None` omits `voice_settings` entirely, which tells ElevenLabs to use the
/// settings saved for that voice on elevenlabs.io — the ones the user tuned on the
/// website. That is different from sending our own defaults, which would override
/// them.
pub fn tts_body(text: &str, model_id: &str, settings: Option<&VoiceSettings>) -> serde_json::Value {
    let mut body = serde_json::json!({
        "text": text,
        "model_id": model_id,
    });
    if let Some(settings) = settings {
        let settings = settings.clamped();
        let mut voice_settings = serde_json::json!({
            "stability": settings.stability,
            "similarity_boost": settings.similarity_boost,
            "use_speaker_boost": settings.use_speaker_boost,
        });
        // v4 removed the Style slider; style is expressed with inline tags in the
        // script instead. Only send the field to models that still have it.
        if supports_style_setting(model_id) {
            voice_settings["style"] = serde_json::json!(settings.style);
        }
        body["voice_settings"] = voice_settings;
    }
    body
}

/// Does this model still take the Style slider? v3 and earlier do; v4 does not.
pub fn supports_style_setting(model_id: &str) -> bool {
    !model_id.trim().to_ascii_lowercase().starts_with("eleven_v4")
}

impl ElevenLabsClient {
    pub fn from_keyring() -> Result<Self, String> {
        let api_key = get_api_key().map_err(|e| e.to_string())?;
        Ok(Self::new(api_key))
    }

    pub fn new(api_key: String) -> Self {
        Self {
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(120))
                .build()
                .unwrap_or_default(),
            api_key,
        }
    }

    pub async fn list_voices(&self) -> Result<Vec<Voice>, String> {
        let response = self
            .client
            .get(format!("{}/voices", ELEVENLABS_API_BASE))
            .header("xi-api-key", &self.api_key)
            .send()
            .await
            .map_err(|e| format!("could not reach ElevenLabs: {}", e))?;

        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|e| format!("could not read ElevenLabs response: {}", e))?;

        if !status.is_success() {
            return Err(response_error(status, &body));
        }

        parse_voices(&body)
    }

    /// The voice's own settings from elevenlabs.io (`GET /voices/{id}/settings`).
    pub async fn voice_settings(&self, voice_id: &str) -> Result<VoiceSettings, String> {
        let response = self
            .client
            .get(format!("{}/voices/{}/settings", ELEVENLABS_API_BASE, voice_id))
            .header("xi-api-key", &self.api_key)
            .send()
            .await
            .map_err(|e| format!("could not reach ElevenLabs: {}", e))?;

        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|e| format!("could not read ElevenLabs response: {}", e))?;
        if !status.is_success() {
            return Err(response_error(status, &body));
        }

        parse_voice_settings(&body)
    }

    pub async fn synthesize(
        &self,
        text: &str,
        voice_id: &str,
        model_id: &str,
        settings: Option<&VoiceSettings>,
    ) -> Result<Vec<u8>, String> {
        let body = tts_body(text, model_id, settings);

        let response = self
            .client
            .post(format!(
                "{}/text-to-speech/{}?output_format=mp3_44100_128",
                ELEVENLABS_API_BASE, voice_id
            ))
            .header("xi-api-key", &self.api_key)
            .header("accept", "audio/mpeg")
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("could not reach ElevenLabs: {}", e))?;

        let status = response.status();
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(response_error(status, &body));
        }

        let bytes = response
            .bytes()
            .await
            .map_err(|e| format!("could not download the generated audio: {}", e))?;
        if bytes.is_empty() {
            return Err("ElevenLabs returned an empty audio file".to_string());
        }
        Ok(bytes.to_vec())
    }

    /// Speech-to-text (Scribe). Used when Whisper is not installed.
    pub async fn transcribe(&self, audio: &Path, model_id: &str) -> Result<String, String> {
        let bytes = std::fs::read(audio)
            .map_err(|e| format!("could not read the recording: {}", e))?;
        let file_name = audio
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("recording.webm")
            .to_string();

        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(file_name)
            .mime_str("application/octet-stream")
            .map_err(|e| e.to_string())?;
        let form = reqwest::multipart::Form::new()
            .part("file", part)
            .text("model_id", model_id.to_string());

        let response = self
            .client
            .post(format!("{}/speech-to-text", ELEVENLABS_API_BASE))
            .header("xi-api-key", &self.api_key)
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("could not reach ElevenLabs: {}", e))?;

        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|e| format!("could not read ElevenLabs response: {}", e))?;
        if !status.is_success() {
            return Err(response_error(status, &body));
        }

        let parsed: serde_json::Value = serde_json::from_str(&body)
            .map_err(|e| format!("could not parse the transcription: {}", e))?;
        parsed
            .get("text")
            .and_then(|text| text.as_str())
            .map(|text| text.trim().to_string())
            .ok_or_else(|| "ElevenLabs returned no transcription text".to_string())
    }

    /// Instant voice cloning from one or more sample files (`POST /voices/add`).
    pub async fn clone_voice(
        &self,
        name: &str,
        description: Option<&str>,
        samples: &[PathBuf],
    ) -> Result<Voice, String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("a name for the cloned voice is required".to_string());
        }
        if samples.is_empty() {
            return Err("provide at least one audio sample to clone a voice".to_string());
        }

        let mut form = reqwest::multipart::Form::new().text("name", name.to_string());
        if let Some(description) = description.map(str::trim).filter(|value| !value.is_empty()) {
            form = form.text("description", description.to_string());
        }
        for sample in samples {
            let bytes = std::fs::read(sample)
                .map_err(|e| format!("could not read sample {}: {}", sample.display(), e))?;
            let file_name = sample
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("sample.mp3")
                .to_string();
            let part = reqwest::multipart::Part::bytes(bytes)
                .file_name(file_name)
                .mime_str("application/octet-stream")
                .map_err(|e| e.to_string())?;
            form = form.part("files", part);
        }

        let response = self
            .client
            .post(format!("{}/voices/add", ELEVENLABS_API_BASE))
            .header("xi-api-key", &self.api_key)
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("could not reach ElevenLabs: {}", e))?;

        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|e| format!("could not read ElevenLabs response: {}", e))?;
        if !status.is_success() {
            return Err(response_error(status, &body));
        }

        let voice_id = parse_clone_response(&body)?;
        Ok(Voice {
            voice_id,
            name: name.to_string(),
            category: "cloned".to_string(),
            description: description.map(|value| value.to_string()),
            preview_url: None,
            labels: serde_json::json!({}),
        })
    }

    /// Delete a cloned voice (`DELETE /voices/{id}`).
    pub async fn delete_voice(&self, voice_id: &str) -> Result<(), String> {
        let response = self
            .client
            .delete(format!("{}/voices/{}", ELEVENLABS_API_BASE, voice_id))
            .header("xi-api-key", &self.api_key)
            .send()
            .await
            .map_err(|e| format!("could not reach ElevenLabs: {}", e))?;

        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|e| format!("could not read ElevenLabs response: {}", e))?;
        if !status.is_success() {
            return Err(response_error(status, &body));
        }
        Ok(())
    }

    /// Convert `audio` to another voice while preserving timing.
    pub async fn speech_to_speech(
        &self,
        audio: &Path,
        voice_id: &str,
        model_id: &str,
        settings: Option<&VoiceSettings>,
        remove_background_noise: bool,
    ) -> Result<Vec<u8>, String> {
        let bytes = std::fs::read(audio)
            .map_err(|e| format!("could not read the source audio: {}", e))?;
        if bytes.is_empty() {
            return Err("the source audio is empty".to_string());
        }
        let file_name = audio
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("audio.wav")
            .to_string();
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(file_name)
            .mime_str("application/octet-stream")
            .map_err(|e| e.to_string())?;
        let mut form = reqwest::multipart::Form::new()
            .part("audio", part)
            .text("model_id", model_id.to_string());
        if let Some(settings) = settings {
            let settings = settings.clamped();
            let json = serde_json::json!({
                "stability": settings.stability,
                "similarity_boost": settings.similarity_boost,
                "style": settings.style,
                "use_speaker_boost": settings.use_speaker_boost,
            });
            form = form.text("voice_settings", json.to_string());
        }
        if remove_background_noise {
            form = form.text("remove_background_noise", "true".to_string());
        }

        let response = self
            .client
            .post(format!(
                "{}/speech-to-speech/{}?output_format=mp3_44100_128",
                ELEVENLABS_API_BASE, voice_id
            ))
            .header("xi-api-key", &self.api_key)
            .header("accept", "audio/mpeg")
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("could not reach ElevenLabs: {}", e))?;

        let status = response.status();
        if !status.is_success() {
            let body = response.text().await.unwrap_or_default();
            return Err(response_error(status, &body));
        }

        let bytes = response
            .bytes()
            .await
            .map_err(|e| format!("could not download the converted audio: {}", e))?;
        if bytes.is_empty() {
            return Err("ElevenLabs returned an empty converted audio file".to_string());
        }
        Ok(bytes.to_vec())
    }
}

// ---------------------------------------------------------------------------
// Voice cache + high-level helpers
// ---------------------------------------------------------------------------

/// Voices fetched from the API, with the time they were fetched.
type CachedVoices = (Instant, Vec<Voice>);

fn voice_cache() -> &'static Mutex<Option<CachedVoices>> {
    static CACHE: OnceLock<Mutex<Option<CachedVoices>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

/// List voices, reusing a short-lived cache so opening the UI does not hammer the
/// API (voice lists change rarely).
pub async fn voices_cached(force_refresh: bool) -> Result<Vec<Voice>, String> {
    if !force_refresh {
        if let Ok(guard) = voice_cache().lock() {
            if let Some((fetched_at, voices)) = guard.as_ref() {
                if fetched_at.elapsed() < VOICE_CACHE_TTL {
                    return Ok(voices.clone());
                }
            }
        }
    }

    let client = ElevenLabsClient::from_keyring()?;
    let voices = client.list_voices().await?;
    if let Ok(mut guard) = voice_cache().lock() {
        *guard = Some((Instant::now(), voices.clone()));
    }
    Ok(voices)
}

/// Invalidate the cached voice list (after cloning or deleting a voice).
pub fn clear_voice_cache() {
    if let Ok(mut guard) = voice_cache().lock() {
        *guard = None;
    }
}

fn voiceover_dir() -> Result<PathBuf, String> {
    let dir = dirs::cache_dir()
        .ok_or("could not resolve the cache directory")?
        .join("clipper")
        .join("voiceovers");
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create voiceover dir: {}", e))?;
    Ok(dir)
}

/// Generate speech for `text` using a voice addressed by name or id.
pub async fn generate_voiceover(
    text: &str,
    voice_query: Option<&str>,
    model_id: Option<&str>,
    settings: Option<VoiceSettings>,
) -> Result<GeneratedVoiceover, String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("voiceover text is empty".to_string());
    }

    let client = ElevenLabsClient::from_keyring()?;
    let voices = voices_cached(false).await?;
    let voice = resolve_voice(&voices, voice_query.unwrap_or(""))?;

    let model = model_id.unwrap_or(DEFAULT_MODEL).to_string();
    // None is meaningful: it asks ElevenLabs for the voice's saved settings.
    let settings = settings.map(|value| value.clamped());

    let bytes = client
        .synthesize(text, &voice.voice_id, &model, settings.as_ref())
        .await?;

    let path = voiceover_dir()?.join(format!("voiceover-{}.mp3", uuid()));
    std::fs::write(&path, bytes).map_err(|e| format!("could not save the voiceover: {}", e))?;

    Ok(GeneratedVoiceover {
        path: path.to_string_lossy().to_string(),
        voice_id: voice.voice_id,
        voice_name: voice.name,
        model_id: model,
    })
}

/// Clone a voice from sample media and invalidate the cached voice list.
pub async fn clone_voice(
    name: &str,
    description: Option<&str>,
    sample_paths: &[PathBuf],
) -> Result<Voice, String> {
    let client = ElevenLabsClient::from_keyring()?;
    let voice = client.clone_voice(name, description, sample_paths).await?;
    clear_voice_cache();
    Ok(voice)
}

/// Delete a cloned voice and invalidate the cached voice list.
pub async fn delete_voice(voice_id: &str) -> Result<(), String> {
    let client = ElevenLabsClient::from_keyring()?;
    client.delete_voice(voice_id).await?;
    clear_voice_cache();
    Ok(())
}

fn extract_audio_segment(
    source: &Path,
    offset: f64,
    duration: f64,
    output: &Path,
) -> Result<(), String> {
    let status = std::process::Command::new("ffmpeg")
        .args([
            "-y",
            "-ss",
            &offset.to_string(),
            "-t",
            &duration.to_string(),
            "-i",
            source.to_str().ok_or("invalid source path")?,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "44100",
            "-c:a",
            "pcm_s16le",
            output.to_str().ok_or("invalid output path")?,
        ])
        .output()
        .map_err(|e| format!("ffmpeg failed: {}", e))?;
    if status.status.success() {
        Ok(())
    } else {
        Err(format!(
            "could not extract the clip audio: {}",
            String::from_utf8_lossy(&status.stderr)
        ))
    }
}

fn fit_audio_duration(input: &Path, output: &Path, duration: f64) -> Result<(), String> {
    let duration = duration.max(0.05);
    let filter = format!("apad,atrim=start=0:end={:.3}", duration);
    let status = std::process::Command::new("ffmpeg")
        .args([
            "-y",
            "-i",
            input.to_str().ok_or("invalid input path")?,
            "-af",
            &filter,
            "-t",
            &format!("{:.3}", duration),
            "-c:a",
            "libmp3lame",
            "-q:a",
            "2",
            output.to_str().ok_or("invalid output path")?,
        ])
        .output()
        .map_err(|e| format!("ffmpeg failed: {}", e))?;
    if status.status.success() {
        Ok(())
    } else {
        Err(format!(
            "could not fit the converted audio: {}",
            String::from_utf8_lossy(&status.stderr)
        ))
    }
}

/// Replace the voice in `source[offset..offset+duration]` with a cloned voice.
#[allow(clippy::too_many_arguments)]
pub async fn replace_voice(
    source: &Path,
    offset: f64,
    duration: f64,
    voice_query: Option<&str>,
    model_id: Option<&str>,
    settings: Option<VoiceSettings>,
    remove_background_noise: bool,
) -> Result<VoiceReplacement, String> {
    if duration <= 0.0 {
        return Err("the clip has no duration".to_string());
    }
    if !crate::media_engine::input_has_audio(source) {
        return Err("the selected clip has no audio to replace".to_string());
    }

    let client = ElevenLabsClient::from_keyring()?;
    let voices = voices_cached(false).await?;
    let voice = resolve_voice(&voices, voice_query.unwrap_or(""))?;

    let dir = voiceover_dir()?;
    let base = uuid();
    let source_audio = dir.join(format!("voice-source-{}.wav", base));
    let converted = dir.join(format!("voice-converted-{}.mp3", base));
    let fitted = dir.join(format!("voice-replacement-{}.mp3", base));

    extract_audio_segment(source, offset, duration, &source_audio)?;
    let model = model_id.unwrap_or(DEFAULT_STS_MODEL).to_string();
    let bytes = client
        .speech_to_speech(
            &source_audio,
            &voice.voice_id,
            &model,
            settings.as_ref(),
            remove_background_noise,
        )
        .await?;
    std::fs::write(&converted, bytes)
        .map_err(|e| format!("could not save the converted audio: {}", e))?;
    fit_audio_duration(&converted, &fitted, duration)?;

    // Keep only the fitted replacement; the intermediates are temporary.
    let _ = std::fs::remove_file(&source_audio);
    let _ = std::fs::remove_file(&converted);

    Ok(VoiceReplacement {
        path: fitted.to_string_lossy().to_string(),
        voice_id: voice.voice_id,
        voice_name: voice.name,
        model_id: model,
        duration,
    })
}

/// Decode a base64 audio note and save it for transcription.
pub fn save_voice_note(data_base64: &str, extension: &str) -> Result<PathBuf, String> {
    let raw = BASE64_STANDARD
        .decode(data_base64)
        .map_err(|e| format!("the recording could not be decoded: {}", e))?;
    if raw.is_empty() {
        return Err("the recording was empty".to_string());
    }

    let safe_extension: String = extension
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(5)
        .collect();
    let extension = if safe_extension.is_empty() {
        "webm".to_string()
    } else {
        safe_extension
    };

    let dir = crate::media_engine::resolve_scratch_dir("voice-notes")?;
    let path = dir.join(format!("note-{}.{}", uuid(), extension));
    std::fs::write(&path, raw).map_err(|e| format!("could not save the recording: {}", e))?;
    Ok(path)
}

fn uuid() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn voice(id: &str, name: &str, category: &str) -> Voice {
        Voice {
            voice_id: id.to_string(),
            name: name.to_string(),
            category: category.to_string(),
            description: None,
            preview_url: None,
            labels: serde_json::json!({}),
        }
    }

    fn sample() -> Vec<Voice> {
        vec![
            voice("id-kevin", "Kevin - Warm, Friendly", "premade"),
            voice("id-rachel", "Rachel", "premade"),
            voice("id-adam", "Adam - Deep Narrator", "premade"),
            voice("id-clone", "Kevin Clone", "cloned"),
            voice("id-custom", "Studio Kevin", "generated"),
        ]
    }


    #[test]
    fn voice_list_skips_entries_without_an_id_instead_of_failing() {
        // The payload that used to break the list: one entry has no voice_id.
        let body = r#"{
            "voices": [
                {"voice_id": "id-kevin", "name": "Kevin", "category": "premade"},
                {"name": "Mystery voice", "category": "cloned"},
                {"voice_id": null, "name": "Null id"},
                {"voice_id": "   ", "name": "Blank id"},
                {"voice_id": "id-rachel", "name": "Rachel", "category": "premade"}
            ]
        }"#;

        let voices = parse_voices(body).expect("the list must survive a bad entry");
        assert_eq!(voices.len(), 2);
        assert_eq!(voices[0].voice_id, "id-kevin");
        assert_eq!(voices[1].voice_id, "id-rachel");
    }

    #[test]
    fn nameless_voices_fall_back_to_their_id() {
        let body = r#"{"voices": [{"voice_id": "id-quiet"}]}"#;
        let voices = parse_voices(body).expect("parsed");
        assert_eq!(voices.len(), 1);
        assert_eq!(voices[0].name, "id-quiet");
        // Names still resolve, so the picker stays usable.
        assert_eq!(resolve_voice(&voices, "id-quiet").expect("found").voice_id, "id-quiet");
    }

    #[test]
    fn unknown_voice_fields_are_ignored() {
        // ElevenLabs adds fields without notice; extra keys must not break parsing.
        let body = r#"{
            "voices": [{
                "voice_id": "id-kevin",
                "name": "Kevin",
                "fine_tuning": {"is_allowed_to_fine_tune": true},
                "settings": {"stability": 0.5},
                "sharing": null
            }],
            "has_more": false,
            "total_count": 1
        }"#;

        let voices = parse_voices(body).expect("parsed");
        assert_eq!(voices.len(), 1);
        assert_eq!(voices[0].name, "Kevin");
    }

    #[test]
    fn unusable_payloads_report_why() {
        // Not JSON at all: the error echoes the start of the response.
        let broken = parse_voices("{\"voices\": [").expect_err("truncated");
        assert!(broken.contains("could not parse the ElevenLabs voice list"), "{}", broken);
        assert!(broken.contains("response starts"), "{}", broken);

        // Voices arrived, but none of them can be used: say so rather than
        // handing back an empty picker.
        let unusable = parse_voices(r#"{"voices": [{"name": "No id"}]}"#).expect_err("unusable");
        assert!(unusable.contains("none had a usable voice_id"), "{}", unusable);

        // An empty list is legitimate (a brand-new account), not an error.
        assert!(parse_voices(r#"{"voices": []}"#).expect("empty").is_empty());
        assert!(parse_voices("{}").expect("missing field").is_empty());
    }

    #[test]
    fn resolves_by_voice_id() {
        let found = resolve_voice(&sample(), "id-rachel").expect("by id");
        assert_eq!(found.name, "Rachel");
    }

    #[test]
    fn resolves_by_common_name_including_descriptor_suffix() {
        let found = resolve_voice(&sample(), "Kevin").expect("by name");
        assert_eq!(found.voice_id, "id-kevin");
        assert_eq!(found.name, "Kevin - Warm, Friendly");
    }

    #[test]
    fn matching_is_case_insensitive_and_trims() {
        let found = resolve_voice(&sample(), "  rAcHeL ").expect("by name");
        assert_eq!(found.voice_id, "id-rachel");
    }

    #[test]
    fn prefers_exact_base_name_over_looser_matches() {
        // "Studio Kevin" contains "kevin" but "Kevin - ..." is the exact base name.
        let found = resolve_voice(&sample(), "kevin").expect("by name");
        assert_eq!(found.voice_id, "id-kevin");
    }

    #[test]
    fn resolves_partial_names() {
        let found = resolve_voice(&sample(), "adam").expect("by name");
        assert_eq!(found.voice_id, "id-adam");
    }

    #[test]
    fn reports_available_names_when_nothing_matches() {
        let error = resolve_voice(&sample(), "nobody").expect_err("no match");
        assert!(error.contains("no voice matches"), "{}", error);
        assert!(error.contains("Rachel"), "{}", error);
    }

    #[test]
    fn rejects_empty_query_and_empty_library() {
        assert!(resolve_voice(&sample(), "   ").is_err());
        assert!(resolve_voice(&[], "kevin").is_err());
    }

    #[test]
    fn v4_leaves_style_to_inline_tags() {
        let settings = VoiceSettings {
            stability: 0.5,
            similarity_boost: 0.75,
            style: 0.6,
            use_speaker_boost: true,
        };

        // v3 and older still accept the slider.
        let v3 = tts_body("hello", "eleven_v3", Some(&settings));
        assert_eq!(v3["voice_settings"]["style"], 0.6);
        assert!(supports_style_setting("eleven_multilingual_v2"));

        // v4 dropped it: sending the field would be ignored at best.
        for model in ["eleven_v4", "eleven_v4_turbo", "ELEVEN_V4"] {
            let body = tts_body("hello", model, Some(&settings));
            assert!(
                body["voice_settings"].get("style").is_none(),
                "{} carried a style setting",
                model
            );
            // The fields v4 still honours are sent.
            assert_eq!(body["voice_settings"]["stability"], 0.5);
            assert_eq!(body["voice_settings"]["similarity_boost"], 0.75);
            assert!(!supports_style_setting(model));
        }
    }

    #[test]
    fn inline_direction_tags_are_passed_through_untouched() {
        // Script direction is the v4 style mechanism, so the text must survive
        // verbatim - brackets, stacked tags and all.
        let script = "[whispers] I never said that. [laughs] Well... [sighs] maybe once.";
        let body = tts_body(script, "eleven_v4", None);
        assert_eq!(body["text"], script);
    }

    #[test]
    fn voice_settings_can_be_left_to_the_account() {
        // Omitting `voice_settings` is how the voice's saved settings win...
        let custom = VoiceSettings {
            stability: 0.2,
            similarity_boost: 0.9,
            style: 0.4,
            use_speaker_boost: false,
        };
        let with = tts_body("hello", "eleven_multilingual_v2", Some(&custom));
        assert_eq!(with["voice_settings"]["stability"], 0.2);
        assert_eq!(with["voice_settings"]["similarity_boost"], 0.9);
        assert_eq!(with["voice_settings"]["use_speaker_boost"], false);

        // ...and leaving the key out is a different request entirely.
        let without = tts_body("hello", "eleven_multilingual_v2", None);
        assert!(without.get("voice_settings").is_none(), "{:?}", without);
        assert_eq!(without["text"], "hello");
        assert_eq!(without["model_id"], "eleven_multilingual_v2");
    }

    #[test]
    fn parses_the_settings_saved_for_a_voice() {
        let body = r#"{
            "stability": 0.35,
            "similarity_boost": 0.8,
            "style": 0.15,
            "use_speaker_boost": false,
            "speed": 1.1
        }"#;
        let parsed = parse_voice_settings(body).expect("parsed");
        assert!((parsed.stability - 0.35).abs() < 1e-9);
        assert!((parsed.similarity_boost - 0.8).abs() < 1e-9);
        assert!((parsed.style - 0.15).abs() < 1e-9);
        assert!(!parsed.use_speaker_boost);

        // Missing fields fall back to the app defaults instead of failing.
        let defaults = parse_voice_settings("{}").expect("defaults");
        assert!((defaults.stability - 0.5).abs() < 1e-9);

        assert!(parse_voice_settings("not json").is_err());
    }

    #[test]
    fn voice_settings_are_clamped() {
        let clamped = VoiceSettings {
            stability: 4.0,
            similarity_boost: -2.0,
            style: 0.5,
            use_speaker_boost: false,
        }
        .clamped();
        assert!((clamped.stability - 1.0).abs() < f64::EPSILON);
        assert!((clamped.similarity_boost - 0.0).abs() < f64::EPSILON);
        assert!(!clamped.use_speaker_boost);
    }

    #[test]
    fn api_errors_are_readable() {
        let message = response_error(
            reqwest::StatusCode::UNAUTHORIZED,
            r#"{"detail":{"status":"invalid_api_key","message":"Invalid API key"}}"#,
        );
        assert!(message.contains("401"));
        assert!(message.contains("Invalid API key"));
    }

    #[test]
    fn parses_cloned_voice_ids() {
        assert_eq!(
            parse_clone_response(r#"{"voice_id":"abc"}"#).expect("voice id"),
            "abc"
        );
        assert_eq!(
            parse_clone_response(r#"{"voiceId":"def"}"#).expect("camel voice id"),
            "def"
        );
        assert!(parse_clone_response(r#"{"voice_id":"   "}"#).is_err());
        assert!(parse_clone_response("not json").is_err());
    }
}
