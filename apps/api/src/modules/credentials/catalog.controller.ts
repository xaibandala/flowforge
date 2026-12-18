import { Controller, Get, Header } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { builtInNodeTypes, credentialTypes } from '@flowforge/nodes';
import { z } from 'zod';

/** JSON Schema of a config; expression fields accept any value. */
function jsonSchema(schema: z.ZodType): unknown {
  try {
    return z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' });
  } catch {
    return {};
  }
}

const nodeTypes = builtInNodeTypes.map((node) => ({
  type: node.type,
  typeVersion: node.typeVersion,
  category: node.category,
  displayName: node.displayName,
  description: node.description,
  icon: node.icon,
  inputs: node.inputs,
  outputs: typeof node.outputs === 'function' ? node.outputs(node.defaultConfig) : node.outputs,
  credentialSlots: node.credentialSlots ?? [],
  configSchema: jsonSchema(node.configSchema),
}));

const credentialTypeList = credentialTypes.map((type) => ({
  type: type.type,
  displayName: type.displayName,
  description: type.description,
  fields: type.fields.map(({ name, label, kind, required, description }) => ({
    name,
    label,
    kind,
    required,
    ...(description ? { description } : {}),
  })),
  testable: type.testable,
}));

/** N1, N2: the same definitions the web app imports, for the Integrations page and clients. */
@ApiTags('catalog')
@ApiBearerAuth()
@Controller()
export class CatalogController {
  /** N1 */
  @Get('node-types')
  @Header('Cache-Control', 'private, max-age=300')
  nodeTypes() {
    return { data: nodeTypes };
  }

  /** N2 */
  @Get('credential-types')
  @Header('Cache-Control', 'private, max-age=300')
  credentialTypes() {
    return { data: credentialTypeList };
  }
}
