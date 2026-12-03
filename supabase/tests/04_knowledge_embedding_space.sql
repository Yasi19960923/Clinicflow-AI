-- v0.5.0 knowledge embedding spaces: every stored vector records a known provider, its model, its real dimension count
-- and a version, so mock vectors can never be passed off as OpenAI vectors (or vice versa).
begin;

insert into organizations (id, name, slug) values ('10000000-0000-0000-0000-0000000000e1', 'Embedding Space Org', 'embedding-space-org-test');
insert into knowledge_documents (id, organization_id, title, category, language, status, body)
  values ('20000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000e1', 'Opening hours', 'OPENING_HOURS', 'en', 'PUBLISHED', 'Synthetic.');

-- A well-formed mock chunk and a well-formed OpenAI chunk are both accepted.
insert into knowledge_chunks (organization_id, document_id, document_version, chunk_index, content, language, embedding,
    embedding_model, embedding_provider, embedding_dimensions, embedding_version)
  values ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 1, 0, 'a', 'en',
    array_fill(0.01::real, array[1536])::vector, 'mock-hash-embedding-1536', 'mock', 1536, 'mock-hash-v1'),
         ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 1, 1, 'b', 'en',
    array_fill(0.01::real, array[1536])::vector, 'text-embedding-3-small', 'openai', 1536, 'openai-v1');

do $$
begin
  begin -- unknown provider
    insert into knowledge_chunks (organization_id, document_id, document_version, chunk_index, content, language, embedding,
        embedding_model, embedding_provider, embedding_dimensions, embedding_version)
      values ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 1, 2, 'c', 'en',
        array_fill(0.01::real, array[1536])::vector, 'some-model', 'other', 1536, 'v1');
    raise exception 'unknown embedding provider accepted';
  exception when check_violation then null;
  end;
  begin -- recorded dimensions differ from the stored vector
    insert into knowledge_chunks (organization_id, document_id, document_version, chunk_index, content, language, embedding,
        embedding_model, embedding_provider, embedding_dimensions, embedding_version)
      values ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 1, 3, 'd', 'en',
        array_fill(0.01::real, array[1536])::vector, 'text-embedding-3-small', 'openai', 768, 'openai-v1');
    raise exception 'mismatched embedding dimensions accepted';
  exception when check_violation then null;
  end;
  begin -- a vector without a recorded version
    insert into knowledge_chunks (organization_id, document_id, document_version, chunk_index, content, language, embedding,
        embedding_model, embedding_provider, embedding_dimensions, embedding_version)
      values ('10000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-0000000000e1', 1, 4, 'e', 'en',
        array_fill(0.01::real, array[1536])::vector, 'text-embedding-3-small', 'openai', 1536, null);
    raise exception 'embedding without a version accepted';
  exception when check_violation then null;
  end;
end $$;

rollback;
