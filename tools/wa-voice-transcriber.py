"""Local JSON-lines worker for faster-whisper (MIT).

Upstream: https://github.com/SYSTRAN/faster-whisper
Loads the small multilingual model once and keeps audio processing offline.
"""
import json
import os
import sys


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    os.environ.setdefault("HF_HOME", r"D:\Codex\cache\huggingface")
    os.environ.setdefault("HF_HUB_CACHE", r"D:\Codex\cache\huggingface\hub")
    try:
        import av
        from faster_whisper import WhisperModel

        # PyAV 19 removed metadata_errors, which faster-whisper 1.2.1 still passes.
        original_open = av.open

        def open_compatible(file, mode="r", **options):
            options.pop("metadata_errors", None)
            return original_open(file, mode=mode, **options)

        av.open = open_compatible

        model_name = os.environ.get("CRM_WA_MODEL", "small")
        if os.path.isabs(model_name) and not os.path.isdir(model_name):
            model_name = "small"
        model = WhisperModel(
            model_name,
            device="cpu",
            compute_type="int8",
            download_root=os.environ["HF_HUB_CACHE"],
        )
    except Exception as error:
        emit({"ok": False, "error": "本地语音模型加载失败：" + str(error)[:350]})
        return

    for line in sys.stdin:
        try:
            request = json.loads(line)
            audio_path = os.path.abspath(str(request.get("path", "")))
            if not os.path.isfile(audio_path):
                raise ValueError("语音文件不存在")
            segments, info = model.transcribe(
                audio_path,
                beam_size=5,
                vad_filter=False,
                condition_on_previous_text=False,
            )
            text = "".join(segment.text for segment in segments).strip()
            emit({"ok": True, "text": text, "language": info.language})
        except Exception as error:
            emit({"ok": False, "error": str(error)[:350]})


if __name__ == "__main__":
    main()
