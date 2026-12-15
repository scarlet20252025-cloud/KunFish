import importlib.util
for name in ('wechatauto','wechatauto_replica','wechatauto_replica.media','wechatauto.media','wechatauto_replica.media_downloader'):
    try:
        spec=importlib.util.find_spec(name)
        print(name, spec.origin if spec else None)
    except Exception as exc:
        print(name, type(exc).__name__, str(exc))
