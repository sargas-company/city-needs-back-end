import { applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

const TAG = 'Admin Search Terms';

export function SwaggerGetSearchTerms() {
  return applyDecorators(
    ApiTags(TAG),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'List generic search terms',
      description:
        'Words that business search treats as optional rather than required. ' +
        'Use them for words common across the whole catalog ("services", "studio") — ' +
        'a word frequent within one category ("cleaning") is the signal search needs ' +
        'and must NOT be listed.',
    }),
    ApiResponse({
      status: 200,
      description: 'Terms returned as an array of strings, sorted alphabetically',
    }),
  );
}

export function SwaggerUpdateSearchTerms() {
  return applyDecorators(
    ApiTags(TAG),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Replace the whole list of generic search terms',
      description:
        'Accepts the raw textarea text (one word per line) or an array of words. ' +
        'Words are normalized — lowercased, split on non-letter characters, and ' +
        'anything shorter than 3 characters or duplicated is dropped without an error. ' +
        'The response contains what was actually stored, so the editor can redraw from it. ' +
        'An empty value clears the list, which is a valid configuration, not an error.',
    }),
    ApiResponse({
      status: 200,
      description: 'Stored terms returned as an array of strings, sorted alphabetically',
    }),
    ApiResponse({ status: 400, description: 'Payload is not a string or an array of strings' }),
  );
}
