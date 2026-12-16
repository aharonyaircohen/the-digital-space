import Box from '@mui/material/Box'

const rim = ['var(--learner-stillness-rim-1)', 'var(--learner-stillness-rim-2)', 'var(--learner-stillness-rim-3)', 'var(--learner-stillness-rim-4)', 'var(--learner-stillness-rim-5)', 'var(--learner-stillness-rim-6)', 'var(--learner-stillness-rim-7)', 'var(--learner-stillness-rim-8)']

export function StoryboardCourseArt({compact = false}: {compact?: boolean}) {
  return <Box data-storyboard-art={compact ? "crop" : "hero"} aria-hidden="true" sx={{ height: compact ? 116 : {xs: 270, md: 430},
    borderRadius: compact ? 2 : '48% 48% 1rem 1rem / 38% 38% 1rem 1rem',
    overflow: 'hidden', bgcolor: 'var(--learner-stillness-surface)', '& svg': {display: 'block', width: '100%', height: '100%'} }}>
      <svg aria-hidden="true" focusable="false" viewBox="0 0 640 640" preserveAspectRatio="xMidYMid slice">
        <defs>
          <radialGradient id="tds-stillness-sky" cx="50%" cy="63%" r="68%">
            <stop stopColor="var(--learner-stillness-sky-start)" />
            <stop offset=".44" stopColor="var(--learner-stillness-sky-mid)" />
            <stop offset="1" stopColor="var(--learner-stillness-sky-end)" />
          </radialGradient>
          <radialGradient id="tds-stillness-halo">
            <stop stopColor="var(--learner-stillness-halo-start)" stopOpacity=".67" />
            <stop offset="1" stopColor="var(--learner-stillness-halo-end)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="tds-stillness-sun" x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="var(--learner-stillness-sun-start)" />
            <stop offset="1" stopColor="var(--learner-stillness-sun-end)" />
          </linearGradient>
        </defs>
        <path fill="url(#tds-stillness-sky)" d="M0 0h640v640H0z" />
        <circle cx="320" cy="337" r="226" fill="url(#tds-stillness-halo)" />
        <path d="M226 374a94 94 0 0 1 188 0z" fill="url(#tds-stillness-sun)" />
        <path d="M-30 375c144-12 216-18 350 0s229 17 350 0v305H-30z" fill="var(--learner-stillness-water)" />
        {rim.map((color, index) => (
          <ellipse
            key={color}
            cx="320"
            cy={396 + index * 13}
            rx={48 + index * 35}
            ry={3 + index * 3.8}
            fill="none"
            stroke={color}
            strokeWidth={1.65 - index / 10}
            opacity={0.86 - index * 0.06}
          />
        ))}
        <circle cx="118" cy="193" r="2" fill="var(--learner-stillness-star)" opacity=".65" />
        <circle cx="470" cy="141" r="2.5" fill="var(--learner-stillness-star)" opacity=".75" />
        <circle cx="507" cy="243" r="1.5" fill="var(--learner-stillness-star)" opacity=".55" />
      </svg>
  </Box>
}
