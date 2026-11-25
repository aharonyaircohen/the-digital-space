import * as migration_20261125_145835_initial_course_schema from './20261125_145835_initial_course_schema';
import * as migration_20261125_175132_add_video_course from './20261125_175132_add_video_course';
import * as migration_20261125_182533_add_google_learner_subject from './20261125_182533_add_google_learner_subject';

export const migrations = [
  {
    up: migration_20261125_145835_initial_course_schema.up,
    down: migration_20261125_145835_initial_course_schema.down,
    name: '20261125_145835_initial_course_schema',
  },
  {
    up: migration_20261125_175132_add_video_course.up,
    down: migration_20261125_175132_add_video_course.down,
    name: '20261125_175132_add_video_course',
  },
  {
    up: migration_20261125_182533_add_google_learner_subject.up,
    down: migration_20261125_182533_add_google_learner_subject.down,
    name: '20261125_182533_add_google_learner_subject'
  },
];
