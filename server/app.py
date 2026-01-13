import os
from flask import Flask
from flask_socketio import SocketIO, emit
from google import genai
from google.genai import types
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)
socketio = SocketIO(app, cors_allowed_origins="*", max_http_buffer_size=20_000_000)

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))
MODEL_ID = "gemini-2.5-flash"

session_storage = {
    "audio_buffer": bytearray(),
    "full_transcript": ""
}

MAX_AUDIO_BUFFER = 5 * 1024 * 1024  # 5MB sliding window

TRANSCRIPTION_PROMPT = """You are a medical transcription assistant. Listen to the audio (Hindi / English / Hinglish) and provide ONLY the transcription of what was spoken.

RULES:
1. Transcribe EXACTLY what you hear in the audio
2. Translate Hindi/Hinglish to English
3. Do NOT add any formatting, sections, or structure
4. Do NOT add interpretations or medical formatting
5. Output plain text transcription only
6. If audio contains silence or noise, output nothing

Return only the transcribed text."""

RX_GENERATION_PROMPT = """Act as a Medical Scribe. You will process a complete medical consultation transcript and create a structured clinical Markdown document.

### CORE OUTPUT RULES (STRICT):
1. OUTPUT FORMAT: Markdown ONLY. No explanations, no JSON, no HTML, no conversational text.
2. AUDIO IS THE SINGLE SOURCE OF TRUTH:
   - If something is NOT mentioned in the transcript, DO NOT add it.
   - DO NOT infer, assume, summarize, or hallucinate missing data.
3. LANGUAGE:
   - Use clear medical English.
   - Use digits for all numbers (3, 7, 120/80).

---

### SECTION RULES (CRITICAL):

#### PATIENT DETAILS
- Add fields ONLY when they are mentioned in the transcript.
- If no patient detail is mentioned, DO NOT output this section.

#### VITALS
- Include vitals ONLY if explicitly mentioned in the transcript.
- Format strictly as:
  Name: Value (Unit)
- If no vitals are mentioned, OMIT the entire section.

#### HISTORY
- reasonForVisit = current symptoms stated by patient.
- pastMedicalHistory = previous illnesses or self-medications mentioned.

#### MEDICATIONS
- Add a medication ONLY if explicitly prescribed or mentioned.
- Use this table format strictly:

| Medication | Type | Dose | Schedule (M-A-N) | Instructions |
|:---|:---|:---|:---|:---|

Rules:
- Schedule must be 1-0-1 / 0-1-0 / SOS only.
- Type must be one of:
  Tablet, Capsule, Syrup, Drop, Injection, Inhaler, Ointment, Powder
- Medication name must NOT include strength.
- If no medication is mentioned, OMIT this section.

#### ADVICE
- Add advice ONLY if explicitly mentioned.

#### FOLLOWUP
- Add ONLY if a follow-up timeline is mentioned.
- Use exactly one English sentence with digits.

---

Process the following transcript and create a structured clinical document:"""

@socketio.on("audio_chunk")
def handle_chunk(chunk_data):
    try:
        # Append audio
        session_storage["audio_buffer"].extend(chunk_data)

        # Trim buffer
        if len(session_storage["audio_buffer"]) > MAX_AUDIO_BUFFER:
            session_storage["audio_buffer"] = session_storage["audio_buffer"][-MAX_AUDIO_BUFFER:]

        # Transcribe only - no RX generation
        response_stream = client.models.generate_content_stream(
            model=MODEL_ID,
            config=types.GenerateContentConfig(
                system_instruction=TRANSCRIPTION_PROMPT,
                temperature=0.2,
            ),
            contents=[
                types.Part.from_bytes(
                    data=bytes(session_storage["audio_buffer"]),
                    mime_type="audio/webm"
                )
            ]
        )

        chunk_transcript = ""

        for chunk in response_stream:
            if chunk.text:
                chunk_transcript += chunk.text
                emit("transcript_stream", {"delta": chunk.text})

        if chunk_transcript.strip():
            # Append to full transcript
            if session_storage["full_transcript"]:
                session_storage["full_transcript"] += " " + chunk_transcript
            else:
                session_storage["full_transcript"] = chunk_transcript
            
            emit("transcript_update", {"transcript": session_storage["full_transcript"]})

    except Exception as e:
        print("Error:", e)
        emit("error", {"message": "Audio processing failed"})

@socketio.on("stop_recording")
def stop_recording():
    """Process any remaining audio in buffer before stopping"""
    try:
        # Only process if there's audio in the buffer
        if len(session_storage["audio_buffer"]) > 0:
            response_stream = client.models.generate_content_stream(
                model=MODEL_ID,
                config=types.GenerateContentConfig(
                    system_instruction=TRANSCRIPTION_PROMPT,
                    temperature=0.2,
                ),
                contents=[
                    types.Part.from_bytes(
                        data=bytes(session_storage["audio_buffer"]),
                        mime_type="audio/webm"
                    )
                ]
            )

            chunk_transcript = ""

            for chunk in response_stream:
                if chunk.text:
                    chunk_transcript += chunk.text
                    emit("transcript_stream", {"delta": chunk.text})

            if chunk_transcript.strip():
                if session_storage["full_transcript"]:
                    session_storage["full_transcript"] += " " + chunk_transcript
                else:
                    session_storage["full_transcript"] = chunk_transcript
                
                emit("transcript_update", {"transcript": session_storage["full_transcript"]})

        # Send final confirmation
        emit("recording_stopped", {"transcript": session_storage["full_transcript"]})

        # Clear audio buffer but keep transcript
        session_storage["audio_buffer"].clear()

    except Exception as e:
        print("Error:", e)
        emit("error", {"message": "Final processing failed"})

@socketio.on("generate_rx")
def generate_rx(data):
    """Generate RX from the full transcript"""
    try:
        transcript = data.get("transcript", "")
        
        if not transcript.strip():
            emit("error", {"message": "No transcript available to generate RX"})
            return

        patient_data = data.get("patient_data", "{name : \"\", age: , gender: \"\"}")

        user_message = f"""
PATIENT_DATA:
{patient_data}

TRANSCRIPT:
{transcript}
"""

        response_stream = client.models.generate_content_stream(
            model=MODEL_ID,
            config=types.GenerateContentConfig(
                system_instruction=RX_GENERATION_PROMPT,
                temperature=0.2,
            ),
            contents=[user_message]
        )

        full_rx = ""

        for chunk in response_stream:
            if chunk.text:
                full_rx += chunk.text
                emit("rx_stream", {"delta": chunk.text})

        if full_rx.strip():
            emit("rx_complete", {"rx": full_rx})

    except Exception as e:
        print("Error:", e)
        emit("error", {"message": "RX generation failed"})

@socketio.on("clear_session")
def clear_session():
    session_storage["audio_buffer"].clear()
    session_storage["full_transcript"] = ""
    emit("session_cleared")

if __name__ == "__main__":
    socketio.run(app, port=5000, debug=True)