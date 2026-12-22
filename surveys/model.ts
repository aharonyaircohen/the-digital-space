import {adminFieldLabel} from '../admin/field-label.ts'
import type {CollectionConfig, CollectionSlug, Field, TextField, Where} from 'payload'
import {surveyAdmin, prepareRevision, fenceAuthoring, auditAuthoring, normalizeRevision, projectCurrentRevision} from './admin'
const deny = () => false
const relationship = (name: string, relationTo: CollectionSlug, required = false): Field => ({name, label: adminFieldLabel(name), type: 'relationship', relationTo, required})
const text = (name: string, required = false): TextField => ({name, label: adminFieldLabel(name), type: 'text', required})
const archive: Field[] = [{name: 'archivedAt', label: "Archived at", type: 'date'}, relationship('archivedBy', 'users'), text('archiveReason')]
const tools = (component: string): Field => ({name: 'surveyTools', label: "Survey tools", type: 'ui', admin: {components: {Field: `./app/(payload)/admin/_components/survey-revision#${component}`}}})
const authoringCollection = (slug: string, fields: Field[]): CollectionConfig => ({
  slug, labels: ({"surveys": {singular:"Survey", plural:"Surveys"},"survey-revisions": {singular:"Survey revision", plural:"Survey revisions"},"survey-assignments": {singular:"Survey assignment", plural:"Survey assignments"}} as Record<string, {singular: string; plural: string}>)[slug],
  admin: {useAsTitle: slug === 'surveys' ? 'title' : slug === 'survey-revisions' ? 'revision' : 'key'},
  access: {create: surveyAdmin, read: surveyAdmin, update: surveyAdmin, delete: deny},
  hooks: {beforeValidate: slug === 'survey-revisions' ? [normalizeRevision] : [], beforeChange: [slug === 'survey-revisions' ? prepareRevision : fenceAuthoring], afterChange: [auditAuthoring], afterRead: slug === 'surveys' ? [projectCurrentRevision] : []},
  fields,
})
export const Surveys: CollectionConfig = {
  ...authoringCollection('surveys', [
    tools('SurveyTools'), {...text('slug', true), unique: true}, text('title', true), ...archive,
    relationship('currentRevision', 'survey-revisions'), {...text('legacyIdentity'), unique:true, admin:{readOnly:true}},
    {name:'revisions', label: "Revisions",type:'join',collection:'survey-revisions',on:'survey'},
    {name:'assignments', label: "Assignments",type:'join',collection:'survey-assignments',on:'survey'},
  ]),
  versions:{drafts:true,maxPerDoc:30},
}
export const SurveyRevisions = authoringCollection('survey-revisions', [
  tools('RevisionTools'), relationship('survey', 'surveys', true),
  {name: 'revision', label: "Revision", type: 'number', required: true, min: 1, admin: {readOnly: true}},
  {name: 'status', label: "Status", type: 'text', required: true, defaultValue: 'draft', validate: (v: unknown) => v === 'draft' || v === 'published' || 'Use draft or published'},
  text('title'), text('intro'), text('thanks'), text('submitLabel'),
  {name: 'questions', label: "Questions", type: 'json', required: true}, {name: 'rawQuestions', label: "Raw questions", type: 'json', required: true, admin: {hidden: true}},
  {...text('envelopeProvenance', true), admin: {readOnly: true}}, {...text('schemaHash', true), admin: {readOnly: true}},
  {name: 'publishedAt', label: "Published at", type: 'date',admin:{readOnly:true}}, relationship('publishedBy', 'users'),
  {...text('legacySnapshotKey'), unique: true,admin:{readOnly:true}},
])
export const SurveyAssignments = authoringCollection('survey-assignments', [
  tools('AssignmentTools'), {...text('key', true), unique: true}, relationship('survey', 'surveys', true),
  {name: 'revision', label: "Revision", type: 'relationship', relationTo: 'survey-revisions', required: true,
    filterOptions: ({data}): Where => ({and: [{status: {equals: 'published'}}, ...(data?.survey ? [{survey: {equals: typeof data.survey === 'object' ? data.survey.id : data.survey}}] : [])]})},
  {name: 'targetType', label: "Target type", type: 'text', required: true, admin: {description: 'course, lesson or standalone'}},
  relationship('course', 'courses'),
  {name: 'lesson', label: "Lesson", type: 'relationship', relationTo: 'lessons', filterOptions: ({data}) => data?.course ? {course: {equals: typeof data.course === 'object' ? data.course.id : data.course}} : true},
  {...text('standaloneSlug'), unique: true},
  {name: 'stage', label: "Stage", type: 'text', required: true, defaultValue: 'custom', admin: {description: 'before, after or custom'}},
  {name: 'enabled', label: "Enabled", type: 'checkbox', required: true, defaultValue: false},
  {name: 'required', label: "Required", type: 'checkbox', required: true, defaultValue: true},
  {name: 'opensAt', label: "Opens at", type: 'date'}, {name: 'closesAt', label: "Closes at", type: 'date'},
  {...text('audience', true), defaultValue: 'enrolled'}, ...archive,
  {name: 'legacySource', label: "Legacy source", type: 'json',admin:{readOnly:true}},
])
// Reverse relationships reuse the existing placement columns; no schema expansion.
export const surveyPlacementField = (on: 'course' | 'lesson'): Field => ({
  name: 'surveyAssignments', label: 'Survey assignments', type: 'join', collection: 'survey-assignments', on,
  access: {read: async ({req}) => (await surveyAdmin({req})) === true}, admin: {allowCreate: true},
})
