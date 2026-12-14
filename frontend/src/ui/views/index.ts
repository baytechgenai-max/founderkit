/** Built-in views, registered in tab order. Importing this module is what makes them available. */
import { viewRegistry } from '../registry';
import type { ViewDefinition } from '../types';
import captable from './captable';
import metrics from './metrics';
import overview from './overview';
import pipeline from './pipeline';
import runway from './runway';

const defaultViews: ViewDefinition[] = [overview, runway, captable, metrics, pipeline];

for (const view of defaultViews) viewRegistry.register(view);

export default defaultViews;
