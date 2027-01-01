/**
 * The tools that fill in templates and change a field, which the server only offers with ZPL_MCP_EDITING=true. They are
 * written as those of ../tools/index.mjs, and save nothing either.
 */
import { inspectTemplate } from './inspect-template.mjs';
import { patchLabelField } from './patch-label-field.mjs';
import { populateTemplate } from './populate-template.mjs';
import { validateTemplateBatch } from './validate-template-batch.mjs';

export const editingTools = [inspectTemplate, populateTemplate, validateTemplateBatch, patchLabelField];
