import * as migration_20261125_145835_initial_course_schema from './20261125_145835_initial_course_schema';

export const migrations = [
  {
    up: migration_20261125_145835_initial_course_schema.up,
    down: migration_20261125_145835_initial_course_schema.down,
    name: '20261125_145835_initial_course_schema'
  },
];
