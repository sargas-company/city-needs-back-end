import { applyDecorators } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

const TAG = 'Admin Service Relations';

export function SwaggerGetServiceRelations() {
  return applyDecorators(
    ApiTags(TAG),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'List the related-services dictionary',
      description:
        'Groups of terms keyed by `sourceTerm`. `related` terms are other contractors able to ' +
        'complete the same need and feed the "More options" section of search. `supporting` ' +
        'terms are cross-selling work and never reach search results.',
    }),
    ApiResponse({
      status: 200,
      description:
        'Array of `{ sourceTerm, related: string[], supporting: string[] }`, sorted by ' +
        'sourceTerm, terms inside a group sorted alphabetically',
    }),
  );
}

export function SwaggerUpdateServiceRelations() {
  return applyDecorators(
    ApiTags(TAG),
    ApiBearerAuth(),
    ApiOperation({
      summary: 'Replace the whole related-services dictionary',
      description:
        'Accepts every group at once; there is no partial update. Terms are normalized — ' +
        'lowercased, runs of non-letter characters collapsed to one space, words shorter than ' +
        '3 characters dropped. Groups whose sourceTerm normalizes to the same text are merged; ' +
        'duplicates, terms equal to their own sourceTerm and groups left without terms are ' +
        'dropped without an error. The response contains what was actually stored, so the ' +
        'editor can redraw from it. An empty array clears the dictionary. Search picks the ' +
        'change up immediately on this instance and within a minute on the others.',
    }),
    ApiResponse({
      status: 200,
      description: 'Stored groups, in the same shape as the GET response',
    }),
    ApiResponse({
      status: 400,
      description:
        'Payload fails validation, or the same term is listed both as related and as ' +
        'supporting for one sourceTerm',
    }),
  );
}
