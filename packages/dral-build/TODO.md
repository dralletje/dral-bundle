# TODO

## Open questions

### Should non-compilable files (e.g. `.css`) be included in the output?

Currently, non-compilable files are copied as-is to the output directory. Should this be the default behavior, or should they be excluded unless explicitly referenced?

Related: if a `--import` loader is registered that handles a non-compilable file type (e.g. a CSS loader), should we still copy the original file to the output? The loader already inlines the content into the importing JS file at compile time, so the original may be redundant.

### Should we inherit the projects tsconfig?

This one is pretty hard, as we need to figure out what options can be copied, etc
