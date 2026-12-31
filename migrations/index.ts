import * as partialPaidCoupons from './20261231_150000_partial_paid_coupons'
import * as masaJourneyRestore from './20261230_180000_masa_journey_restore'
import * as emailCohortBindings from './20261230_170000_email_cohort_bindings'
import * as growMakePayments from './20261230_160000_grow_make_payments'
import * as cohortEmailReadiness from './20261230_150000_cohort_email_readiness'
import * as paymentSimulation from './20261230_140000_payment_simulation'
import * as enrollmentConfirmationEmail from './20261230_120000_enrollment_confirmation_email'
import * as masaNoHeadline from './20261229_210000_masa_waitlist_no_headline'
import * as masaCatalogCard from './20261229_200000_masa_catalog_card'
import * as paymentScheduleRule from './20261229_190000_payment_schedule_rule'
import * as masaFreeRegistration from './20261229_180000_masa_free_registration'
import * as chronicCleanSlug from './20261229_120000_chronic_dehydration_clean_slug.ts'
import * as chronicReleaseBackup from './20261228_160000_chronic_dehydration_release_backup.ts'
import * as waitlistConversion from './20261222_160000_waitlist_conversion'
import * as adminReconciliation from './20261222_120000_admin_reconciliation'
import * as courseWaitlist from './20261221_150000_course_waitlist'
import * as socialMetadata from './20261221_120000_article_social_image';
import * as courseOfferings from './20261220_120000_course_offerings'
import * as cmsSurveys from './20261219_120000_cms_surveys'
import * as cmsLifecycle from './20261218_160000_cms_lifecycle'
import * as articleBytes from './20261218_120000_article_bytes'
import * as migration_20261216_120553_articles from './20261216_120553_articles';
import * as journeyCopy from './20261215_220000_journey_copy'
import * as systemArticle from './20261215_210000_system_article'
import * as courseCatalog from './20261215_200000_course_catalog'
import * as siteFoundation from './20261215_190000_site_foundation';
import * as migration_20261208_160000_preview_drafts_permission from './20261208_160000_preview_drafts_permission';
import * as migration_20261125_145835_initial_course_schema from './20261125_145835_initial_course_schema';
import * as migration_20261125_175132_add_video_course from './20261125_175132_add_video_course';
import * as migration_20261125_182533_add_google_learner_subject from './20261125_182533_add_google_learner_subject';
import * as migration_20261125_201907_google_owner_admin from './20261125_201907_google_owner_admin';
import * as migration_20261125_203105_google_owner_binding from './20261125_203105_google_owner_binding';
import * as migration_20261128_154853_r2_media_storage from './20261128_154853_r2_media_storage';
import * as migration_20261128_160604_google_learner_auth from './20261128_160604_google_learner_auth';
import * as migration_20261128_162713_student_management from './20261128_162713_student_management';
import * as migration_20261128_164743_learner_progress from './20261128_164743_learner_progress';
import * as migration_20261128_172046_course_surveys from './20261128_172046_course_surveys';
import * as migration_20261128_174131_integrations from './20261128_174131_integrations';
import * as migration_20261128_190855_unique_smoove_id from './20261128_190855_unique_smoove_id';
import * as migration_20261129_080808_grow_payments from './20261129_080808_grow_payments';
import * as migration_20261129_151200_course_consents from './20261129_151200_course_consents';
import * as migration_20261129_161500_coupons from './20261129_161500_coupons';
import * as migration_20261129_174305_course_emails from './20261129_174305_course_emails';
import * as migration_20261129_221000_survey_model from './20261129_221000_survey_model';
import * as migration_20261129_230000_survey_response_lock from './20261129_230000_survey_response_lock';
import * as migration_20261129_233500_consent_marketing_opt_in from './20261129_233500_consent_marketing_opt_in';
import * as migration_20261130_000500_email_test_sends from './20261130_000500_email_test_sends';
import * as migration_20261130_003000_lesson_publish_at from './20261130_003000_lesson_publish_at';
import * as migration_20261130_012000_email_suppressions from './20261130_012000_email_suppressions';
import * as migration_20261130_064500_lesson_playback_position from './20261130_064500_lesson_playback_position';
import * as migration_20261130_173000_user_test_flag from './20261130_173000_user_test_flag';
import * as migration_20261201_090000_lesson_duration_seconds from './20261201_090000_lesson_duration_seconds';
import * as migration_20261201_091500_email_job_heartbeats from './20261201_091500_email_job_heartbeats';
import * as migration_20261201_150000_course_emails_requires_lesson from './20261201_150000_course_emails_requires_lesson';
import * as migration_20261201_120000_survey_closing_toggle from './20261201_120000_survey_closing_toggle';
import * as migration_20261202_090000_email_send_delivery_events from './20261202_090000_email_send_delivery_events';
import * as migration_20261202_090000_course_interest from './20261202_090000_course_interest';
import * as migration_20261206_090000_course_screenings from './20261206_090000_course_screenings';

export const migrations = [
  // New site tables are additive; existing course rows remain untouched.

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
    name: '20261125_182533_add_google_learner_subject',
  },
  {
    up: migration_20261125_201907_google_owner_admin.up,
    down: migration_20261125_201907_google_owner_admin.down,
    name: '20261125_201907_google_owner_admin',
  },
  {
    up: migration_20261125_203105_google_owner_binding.up,
    down: migration_20261125_203105_google_owner_binding.down,
    name: '20261125_203105_google_owner_binding',
  },
  {
    up: migration_20261128_154853_r2_media_storage.up,
    down: migration_20261128_154853_r2_media_storage.down,
    name: '20261128_154853_r2_media_storage',
  },
  {
    up: migration_20261128_160604_google_learner_auth.up,
    down: migration_20261128_160604_google_learner_auth.down,
    name: '20261128_160604_google_learner_auth',
  },
  {
    up: migration_20261128_162713_student_management.up,
    down: migration_20261128_162713_student_management.down,
    name: '20261128_162713_student_management',
  },
  {
    up: migration_20261128_164743_learner_progress.up,
    down: migration_20261128_164743_learner_progress.down,
    name: '20261128_164743_learner_progress',
  },
  {
    up: migration_20261128_172046_course_surveys.up,
    down: migration_20261128_172046_course_surveys.down,
    name: '20261128_172046_course_surveys',
  },
  {
    up: migration_20261128_174131_integrations.up,
    down: migration_20261128_174131_integrations.down,
    name: '20261128_174131_integrations',
  },
  {
    up: migration_20261128_190855_unique_smoove_id.up,
    down: migration_20261128_190855_unique_smoove_id.down,
    name: '20261128_190855_unique_smoove_id',
  },
  {
    up: migration_20261129_080808_grow_payments.up,
    down: migration_20261129_080808_grow_payments.down,
    name: '20261129_080808_grow_payments',
  },
  {
    up: migration_20261129_151200_course_consents.up,
    down: migration_20261129_151200_course_consents.down,
    name: '20261129_151200_course_consents',
  },
  {
    up: migration_20261129_161500_coupons.up,
    down: migration_20261129_161500_coupons.down,
    name: '20261129_161500_coupons',
  },
  {
    up: migration_20261129_174305_course_emails.up,
    down: migration_20261129_174305_course_emails.down,
    name: '20261129_174305_course_emails'
  },
  {
    up: migration_20261129_221000_survey_model.up,
    down: migration_20261129_221000_survey_model.down,
    name: '20261129_221000_survey_model'
  },
  {
    up: migration_20261129_230000_survey_response_lock.up,
    down: migration_20261129_230000_survey_response_lock.down,
    name: '20261129_230000_survey_response_lock'
  },
  {
    up: migration_20261129_233500_consent_marketing_opt_in.up,
    down: migration_20261129_233500_consent_marketing_opt_in.down,
    name: '20261129_233500_consent_marketing_opt_in',
  },
  {
    up: migration_20261130_000500_email_test_sends.up,
    down: migration_20261130_000500_email_test_sends.down,
    name: '20261130_000500_email_test_sends',
  },
  {
    up: migration_20261130_003000_lesson_publish_at.up,
    down: migration_20261130_003000_lesson_publish_at.down,
    name: '20261130_003000_lesson_publish_at',
  },
  {
    up: migration_20261130_012000_email_suppressions.up,
    down: migration_20261130_012000_email_suppressions.down,
    name: '20261130_012000_email_suppressions',
  },
  {
    up: migration_20261130_064500_lesson_playback_position.up,
    down: migration_20261130_064500_lesson_playback_position.down,
    name: '20261130_064500_lesson_playback_position',
  },
  {
    up: migration_20261130_173000_user_test_flag.up,
    down: migration_20261130_173000_user_test_flag.down,
    name: '20261130_173000_user_test_flag',
  },
  {
    up: migration_20261201_090000_lesson_duration_seconds.up,
    down: migration_20261201_090000_lesson_duration_seconds.down,
    name: '20261201_090000_lesson_duration_seconds',
  },
  {
    up: migration_20261201_091500_email_job_heartbeats.up,
    down: migration_20261201_091500_email_job_heartbeats.down,
    name: '20261201_091500_email_job_heartbeats',
  },
  {
    up: migration_20261201_120000_survey_closing_toggle.up,
    down: migration_20261201_120000_survey_closing_toggle.down,
    name: '20261201_120000_survey_closing_toggle',
  },
  {
    up: migration_20261201_150000_course_emails_requires_lesson.up,
    down: migration_20261201_150000_course_emails_requires_lesson.down,
    name: '20261201_150000_course_emails_requires_lesson',
  },
  {
    up: migration_20261202_090000_email_send_delivery_events.up,
    down: migration_20261202_090000_email_send_delivery_events.down,
    name: '20261202_090000_email_send_delivery_events',
  },
  {
    up: migration_20261202_090000_course_interest.up,
    down: migration_20261202_090000_course_interest.down,
    name: '20261202_090000_course_interest',
  },
  {
    up: migration_20261206_090000_course_screenings.up,
    down: migration_20261206_090000_course_screenings.down,
    name: '20261206_090000_course_screenings',
  },
  {
    up: migration_20261208_160000_preview_drafts_permission.up,
    down: migration_20261208_160000_preview_drafts_permission.down,
    name: '20261208_160000_preview_drafts_permission',
  },
  {up: siteFoundation.up, down: siteFoundation.down, name: '20261215_190000_site_foundation'},
  {up: courseCatalog.up, down: courseCatalog.down, name: '20261215_200000_course_catalog'},
  {up: systemArticle.up, down: systemArticle.down, name: '20261215_210000_system_article'},
  {up: journeyCopy.up, down: journeyCopy.down, name: '20261215_220000_journey_copy'},
  {up: migration_20261216_120553_articles.up, down: migration_20261216_120553_articles.down, name: '20261216_120553_articles'},
  {up: articleBytes.up, down: articleBytes.down, name: '20261218_120000_article_bytes'},
  {up: cmsLifecycle.up, down: cmsLifecycle.down, name: '20261218_160000_cms_lifecycle'},
  {up: cmsSurveys.up, down: cmsSurveys.down, name: '20261219_120000_cms_surveys'},
  {up: courseOfferings.up, down: courseOfferings.down, name: '20261220_120000_course_offerings'},
  {up:socialMetadata.up,down:socialMetadata.down,name:'20261221_120000_article_social_image'},
  {up:courseWaitlist.up,down:courseWaitlist.down,name:'20261221_150000_course_waitlist'},
  {up:adminReconciliation.up,down:adminReconciliation.down,name:'20261222_120000_admin_reconciliation'},
  {up:waitlistConversion.up,down:waitlistConversion.down,name:'20261222_160000_waitlist_conversion'},
  {up:chronicReleaseBackup.up,down:chronicReleaseBackup.down,name:'20261228_160000_chronic_dehydration_release_backup'},
  {up:chronicCleanSlug.up,down:chronicCleanSlug.down,name:'20261229_120000_chronic_dehydration_clean_slug'},
  {up:masaFreeRegistration.up,down:masaFreeRegistration.down,name:'20261229_180000_masa_free_registration'},
  {up:paymentScheduleRule.up,down:paymentScheduleRule.down,name:'20261229_190000_payment_schedule_rule'},
  {up:masaCatalogCard.up,down:masaCatalogCard.down,name:'20261229_200000_masa_catalog_card'},
  {up:masaNoHeadline.up,down:masaNoHeadline.down,name:'20261229_210000_masa_waitlist_no_headline'},
  {up:enrollmentConfirmationEmail.up,down:enrollmentConfirmationEmail.down,name:'20261230_120000_enrollment_confirmation_email'},
  {up:paymentSimulation.up,down:paymentSimulation.down,name:'20261230_140000_payment_simulation'},
  {up:cohortEmailReadiness.up,down:cohortEmailReadiness.down,name:'20261230_150000_cohort_email_readiness'},
  {up:growMakePayments.up,down:growMakePayments.down,name:'20261230_160000_grow_make_payments'},
  {up:emailCohortBindings.up,down:emailCohortBindings.down,name:'20261230_170000_email_cohort_bindings'},
  {up:masaJourneyRestore.up,down:masaJourneyRestore.down,name:'20261230_180000_masa_journey_restore'},
  {up:partialPaidCoupons.up,down:partialPaidCoupons.down,name:'20261231_150000_partial_paid_coupons'},
];
