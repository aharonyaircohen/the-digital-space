"""The sole ordered profile/model source; availability always comes from a fresh CLI catalog."""
ZEN = tuple('opencode/' + name for name in (
    'hy4-flash-free', 'subq-savant-1.4-free', 'deepseek-v4.1-flash-free',
    'big-pickle', 'iceman-free', 'flint-v1.1-free', 'nemotron-3.5-super-vl-free',
    'nemotron-3.5-lightning-free', 'mimo-v2.6-flash-free', 'muse-ember-1.1-free',
    'seaglass-alpha-free', 'tidepool-alpha-free', 'tinsel-alpha-free'))
BOX = ZEN + tuple('nvidia-free/' + name for name in (
    'mistral-large-4', 'nemotron-3-ultra', 'nemotron-3.5-lightning', 'nemotron-3.5-super-vl')) + tuple(
    'openrouter-free/' + name for name in (
        'nemotron-3-ultra', 'nemotron-3.5-lightning', 'nemotron-3.5-super-vl'))
PROFILES = {'ocdev': ZEN, 'box': BOX, 'mac': ZEN}
CODEX_MARKER = 'EXTERNAL_CODEX_FALLBACK_REQUIRES_TWO_FAILED_OPENCODE_ROUNDS'
