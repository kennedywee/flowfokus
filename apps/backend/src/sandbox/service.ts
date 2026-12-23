import { Context, Effect, Layer } from 'effect'
import { type ApiError, apiError } from '../http/errors.ts'
import { type CodeAnswer, type CodeLoader, runCode } from './run.ts'

type CodeRequest = Parameters<typeof runCode>[1]

export class AppCode extends Context.Service<
  AppCode,
  { run(request: CodeRequest): Effect.Effect<CodeAnswer, ApiError> }
>()('flowfokus/backend/AppCode') {
  static layer(loader: CodeLoader | undefined): Layer.Layer<AppCode> {
    return Layer.succeed(
      AppCode,
      AppCode.of({
        run: (request) =>
          loader
            ? Effect.promise(() => runCode(loader, request))
            : Effect.fail(apiError(503, 'code_unavailable', 'App code cannot run here yet.')),
      }),
    )
  }
}
