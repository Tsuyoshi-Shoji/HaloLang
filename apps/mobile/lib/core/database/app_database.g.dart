// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'app_database.dart';

// ignore_for_file: type=lint
class $SettingsTable extends Settings
    with TableInfo<$SettingsTable, SettingRow> {
  @override
  final GeneratedDatabase attachedDatabase;
  final String? _alias;
  $SettingsTable(this.attachedDatabase, [this._alias]);
  static const VerificationMeta _keyMeta = const VerificationMeta('key');
  @override
  late final GeneratedColumn<String> key = GeneratedColumn<String>(
    'key',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _valueMeta = const VerificationMeta('value');
  @override
  late final GeneratedColumn<String> value = GeneratedColumn<String>(
    'value',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  @override
  List<GeneratedColumn> get $columns => [key, value];
  @override
  String get aliasedName => _alias ?? actualTableName;
  @override
  String get actualTableName => $name;
  static const String $name = 'settings';
  @override
  VerificationContext validateIntegrity(
    Insertable<SettingRow> instance, {
    bool isInserting = false,
  }) {
    final context = VerificationContext();
    final data = instance.toColumns(true);
    if (data.containsKey('key')) {
      context.handle(
        _keyMeta,
        key.isAcceptableOrUnknown(data['key']!, _keyMeta),
      );
    } else if (isInserting) {
      context.missing(_keyMeta);
    }
    if (data.containsKey('value')) {
      context.handle(
        _valueMeta,
        value.isAcceptableOrUnknown(data['value']!, _valueMeta),
      );
    } else if (isInserting) {
      context.missing(_valueMeta);
    }
    return context;
  }

  @override
  Set<GeneratedColumn> get $primaryKey => {key};
  @override
  SettingRow map(Map<String, dynamic> data, {String? tablePrefix}) {
    final effectivePrefix = tablePrefix != null ? '$tablePrefix.' : '';
    return SettingRow(
      key: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}key'],
      )!,
      value: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}value'],
      )!,
    );
  }

  @override
  $SettingsTable createAlias(String alias) {
    return $SettingsTable(attachedDatabase, alias);
  }
}

class SettingRow extends DataClass implements Insertable<SettingRow> {
  final String key;
  final String value;
  const SettingRow({required this.key, required this.value});
  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    map['key'] = Variable<String>(key);
    map['value'] = Variable<String>(value);
    return map;
  }

  SettingsCompanion toCompanion(bool nullToAbsent) {
    return SettingsCompanion(key: Value(key), value: Value(value));
  }

  factory SettingRow.fromJson(
    Map<String, dynamic> json, {
    ValueSerializer? serializer,
  }) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return SettingRow(
      key: serializer.fromJson<String>(json['key']),
      value: serializer.fromJson<String>(json['value']),
    );
  }
  @override
  Map<String, dynamic> toJson({ValueSerializer? serializer}) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return <String, dynamic>{
      'key': serializer.toJson<String>(key),
      'value': serializer.toJson<String>(value),
    };
  }

  SettingRow copyWith({String? key, String? value}) =>
      SettingRow(key: key ?? this.key, value: value ?? this.value);
  SettingRow copyWithCompanion(SettingsCompanion data) {
    return SettingRow(
      key: data.key.present ? data.key.value : this.key,
      value: data.value.present ? data.value.value : this.value,
    );
  }

  @override
  String toString() {
    return (StringBuffer('SettingRow(')
          ..write('key: $key, ')
          ..write('value: $value')
          ..write(')'))
        .toString();
  }

  @override
  int get hashCode => Object.hash(key, value);
  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      (other is SettingRow &&
          other.key == this.key &&
          other.value == this.value);
}

class SettingsCompanion extends UpdateCompanion<SettingRow> {
  final Value<String> key;
  final Value<String> value;
  final Value<int> rowid;
  const SettingsCompanion({
    this.key = const Value.absent(),
    this.value = const Value.absent(),
    this.rowid = const Value.absent(),
  });
  SettingsCompanion.insert({
    required String key,
    required String value,
    this.rowid = const Value.absent(),
  }) : key = Value(key),
       value = Value(value);
  static Insertable<SettingRow> custom({
    Expression<String>? key,
    Expression<String>? value,
    Expression<int>? rowid,
  }) {
    return RawValuesInsertable({
      if (key != null) 'key': key,
      if (value != null) 'value': value,
      if (rowid != null) 'rowid': rowid,
    });
  }

  SettingsCompanion copyWith({
    Value<String>? key,
    Value<String>? value,
    Value<int>? rowid,
  }) {
    return SettingsCompanion(
      key: key ?? this.key,
      value: value ?? this.value,
      rowid: rowid ?? this.rowid,
    );
  }

  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    if (key.present) {
      map['key'] = Variable<String>(key.value);
    }
    if (value.present) {
      map['value'] = Variable<String>(value.value);
    }
    if (rowid.present) {
      map['rowid'] = Variable<int>(rowid.value);
    }
    return map;
  }

  @override
  String toString() {
    return (StringBuffer('SettingsCompanion(')
          ..write('key: $key, ')
          ..write('value: $value, ')
          ..write('rowid: $rowid')
          ..write(')'))
        .toString();
  }
}

class $LearningRecordsTable extends LearningRecords
    with TableInfo<$LearningRecordsTable, LearningRecordRow> {
  @override
  final GeneratedDatabase attachedDatabase;
  final String? _alias;
  $LearningRecordsTable(this.attachedDatabase, [this._alias]);
  static const VerificationMeta _learningLanguageMeta = const VerificationMeta(
    'learningLanguage',
  );
  @override
  late final GeneratedColumn<String> learningLanguage = GeneratedColumn<String>(
    'learning_language',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _occupationCodeMeta = const VerificationMeta(
    'occupationCode',
  );
  @override
  late final GeneratedColumn<String> occupationCode = GeneratedColumn<String>(
    'occupation_code',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _sceneIdsMeta = const VerificationMeta(
    'sceneIds',
  );
  @override
  late final GeneratedColumn<String> sceneIds = GeneratedColumn<String>(
    'scene_ids',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _presentedVocabularyIdsMeta =
      const VerificationMeta('presentedVocabularyIds');
  @override
  late final GeneratedColumn<String> presentedVocabularyIds =
      GeneratedColumn<String>(
        'presented_vocabulary_ids',
        aliasedName,
        false,
        type: DriftSqlType.string,
        requiredDuringInsert: true,
      );
  static const VerificationMeta _usedVocabularyIdsMeta = const VerificationMeta(
    'usedVocabularyIds',
  );
  @override
  late final GeneratedColumn<String> usedVocabularyIds =
      GeneratedColumn<String>(
        'used_vocabulary_ids',
        aliasedName,
        false,
        type: DriftSqlType.string,
        requiredDuringInsert: true,
      );
  static const VerificationMeta _hintCountsMeta = const VerificationMeta(
    'hintCounts',
  );
  @override
  late final GeneratedColumn<String> hintCounts = GeneratedColumn<String>(
    'hint_counts',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _lastUsedAtMeta = const VerificationMeta(
    'lastUsedAt',
  );
  @override
  late final GeneratedColumn<int> lastUsedAt = GeneratedColumn<int>(
    'last_used_at',
    aliasedName,
    false,
    type: DriftSqlType.int,
    requiredDuringInsert: true,
  );
  @override
  List<GeneratedColumn> get $columns => [
    learningLanguage,
    occupationCode,
    sceneIds,
    presentedVocabularyIds,
    usedVocabularyIds,
    hintCounts,
    lastUsedAt,
  ];
  @override
  String get aliasedName => _alias ?? actualTableName;
  @override
  String get actualTableName => $name;
  static const String $name = 'learning_records';
  @override
  VerificationContext validateIntegrity(
    Insertable<LearningRecordRow> instance, {
    bool isInserting = false,
  }) {
    final context = VerificationContext();
    final data = instance.toColumns(true);
    if (data.containsKey('learning_language')) {
      context.handle(
        _learningLanguageMeta,
        learningLanguage.isAcceptableOrUnknown(
          data['learning_language']!,
          _learningLanguageMeta,
        ),
      );
    } else if (isInserting) {
      context.missing(_learningLanguageMeta);
    }
    if (data.containsKey('occupation_code')) {
      context.handle(
        _occupationCodeMeta,
        occupationCode.isAcceptableOrUnknown(
          data['occupation_code']!,
          _occupationCodeMeta,
        ),
      );
    } else if (isInserting) {
      context.missing(_occupationCodeMeta);
    }
    if (data.containsKey('scene_ids')) {
      context.handle(
        _sceneIdsMeta,
        sceneIds.isAcceptableOrUnknown(data['scene_ids']!, _sceneIdsMeta),
      );
    } else if (isInserting) {
      context.missing(_sceneIdsMeta);
    }
    if (data.containsKey('presented_vocabulary_ids')) {
      context.handle(
        _presentedVocabularyIdsMeta,
        presentedVocabularyIds.isAcceptableOrUnknown(
          data['presented_vocabulary_ids']!,
          _presentedVocabularyIdsMeta,
        ),
      );
    } else if (isInserting) {
      context.missing(_presentedVocabularyIdsMeta);
    }
    if (data.containsKey('used_vocabulary_ids')) {
      context.handle(
        _usedVocabularyIdsMeta,
        usedVocabularyIds.isAcceptableOrUnknown(
          data['used_vocabulary_ids']!,
          _usedVocabularyIdsMeta,
        ),
      );
    } else if (isInserting) {
      context.missing(_usedVocabularyIdsMeta);
    }
    if (data.containsKey('hint_counts')) {
      context.handle(
        _hintCountsMeta,
        hintCounts.isAcceptableOrUnknown(data['hint_counts']!, _hintCountsMeta),
      );
    } else if (isInserting) {
      context.missing(_hintCountsMeta);
    }
    if (data.containsKey('last_used_at')) {
      context.handle(
        _lastUsedAtMeta,
        lastUsedAt.isAcceptableOrUnknown(
          data['last_used_at']!,
          _lastUsedAtMeta,
        ),
      );
    } else if (isInserting) {
      context.missing(_lastUsedAtMeta);
    }
    return context;
  }

  @override
  Set<GeneratedColumn> get $primaryKey => {learningLanguage, occupationCode};
  @override
  LearningRecordRow map(Map<String, dynamic> data, {String? tablePrefix}) {
    final effectivePrefix = tablePrefix != null ? '$tablePrefix.' : '';
    return LearningRecordRow(
      learningLanguage: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}learning_language'],
      )!,
      occupationCode: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}occupation_code'],
      )!,
      sceneIds: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}scene_ids'],
      )!,
      presentedVocabularyIds: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}presented_vocabulary_ids'],
      )!,
      usedVocabularyIds: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}used_vocabulary_ids'],
      )!,
      hintCounts: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}hint_counts'],
      )!,
      lastUsedAt: attachedDatabase.typeMapping.read(
        DriftSqlType.int,
        data['${effectivePrefix}last_used_at'],
      )!,
    );
  }

  @override
  $LearningRecordsTable createAlias(String alias) {
    return $LearningRecordsTable(attachedDatabase, alias);
  }
}

class LearningRecordRow extends DataClass
    implements Insertable<LearningRecordRow> {
  final String learningLanguage;
  final String occupationCode;
  final String sceneIds;
  final String presentedVocabularyIds;
  final String usedVocabularyIds;
  final String hintCounts;
  final int lastUsedAt;
  const LearningRecordRow({
    required this.learningLanguage,
    required this.occupationCode,
    required this.sceneIds,
    required this.presentedVocabularyIds,
    required this.usedVocabularyIds,
    required this.hintCounts,
    required this.lastUsedAt,
  });
  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    map['learning_language'] = Variable<String>(learningLanguage);
    map['occupation_code'] = Variable<String>(occupationCode);
    map['scene_ids'] = Variable<String>(sceneIds);
    map['presented_vocabulary_ids'] = Variable<String>(presentedVocabularyIds);
    map['used_vocabulary_ids'] = Variable<String>(usedVocabularyIds);
    map['hint_counts'] = Variable<String>(hintCounts);
    map['last_used_at'] = Variable<int>(lastUsedAt);
    return map;
  }

  LearningRecordsCompanion toCompanion(bool nullToAbsent) {
    return LearningRecordsCompanion(
      learningLanguage: Value(learningLanguage),
      occupationCode: Value(occupationCode),
      sceneIds: Value(sceneIds),
      presentedVocabularyIds: Value(presentedVocabularyIds),
      usedVocabularyIds: Value(usedVocabularyIds),
      hintCounts: Value(hintCounts),
      lastUsedAt: Value(lastUsedAt),
    );
  }

  factory LearningRecordRow.fromJson(
    Map<String, dynamic> json, {
    ValueSerializer? serializer,
  }) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return LearningRecordRow(
      learningLanguage: serializer.fromJson<String>(json['learningLanguage']),
      occupationCode: serializer.fromJson<String>(json['occupationCode']),
      sceneIds: serializer.fromJson<String>(json['sceneIds']),
      presentedVocabularyIds: serializer.fromJson<String>(
        json['presentedVocabularyIds'],
      ),
      usedVocabularyIds: serializer.fromJson<String>(json['usedVocabularyIds']),
      hintCounts: serializer.fromJson<String>(json['hintCounts']),
      lastUsedAt: serializer.fromJson<int>(json['lastUsedAt']),
    );
  }
  @override
  Map<String, dynamic> toJson({ValueSerializer? serializer}) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return <String, dynamic>{
      'learningLanguage': serializer.toJson<String>(learningLanguage),
      'occupationCode': serializer.toJson<String>(occupationCode),
      'sceneIds': serializer.toJson<String>(sceneIds),
      'presentedVocabularyIds': serializer.toJson<String>(
        presentedVocabularyIds,
      ),
      'usedVocabularyIds': serializer.toJson<String>(usedVocabularyIds),
      'hintCounts': serializer.toJson<String>(hintCounts),
      'lastUsedAt': serializer.toJson<int>(lastUsedAt),
    };
  }

  LearningRecordRow copyWith({
    String? learningLanguage,
    String? occupationCode,
    String? sceneIds,
    String? presentedVocabularyIds,
    String? usedVocabularyIds,
    String? hintCounts,
    int? lastUsedAt,
  }) => LearningRecordRow(
    learningLanguage: learningLanguage ?? this.learningLanguage,
    occupationCode: occupationCode ?? this.occupationCode,
    sceneIds: sceneIds ?? this.sceneIds,
    presentedVocabularyIds:
        presentedVocabularyIds ?? this.presentedVocabularyIds,
    usedVocabularyIds: usedVocabularyIds ?? this.usedVocabularyIds,
    hintCounts: hintCounts ?? this.hintCounts,
    lastUsedAt: lastUsedAt ?? this.lastUsedAt,
  );
  LearningRecordRow copyWithCompanion(LearningRecordsCompanion data) {
    return LearningRecordRow(
      learningLanguage: data.learningLanguage.present
          ? data.learningLanguage.value
          : this.learningLanguage,
      occupationCode: data.occupationCode.present
          ? data.occupationCode.value
          : this.occupationCode,
      sceneIds: data.sceneIds.present ? data.sceneIds.value : this.sceneIds,
      presentedVocabularyIds: data.presentedVocabularyIds.present
          ? data.presentedVocabularyIds.value
          : this.presentedVocabularyIds,
      usedVocabularyIds: data.usedVocabularyIds.present
          ? data.usedVocabularyIds.value
          : this.usedVocabularyIds,
      hintCounts: data.hintCounts.present
          ? data.hintCounts.value
          : this.hintCounts,
      lastUsedAt: data.lastUsedAt.present
          ? data.lastUsedAt.value
          : this.lastUsedAt,
    );
  }

  @override
  String toString() {
    return (StringBuffer('LearningRecordRow(')
          ..write('learningLanguage: $learningLanguage, ')
          ..write('occupationCode: $occupationCode, ')
          ..write('sceneIds: $sceneIds, ')
          ..write('presentedVocabularyIds: $presentedVocabularyIds, ')
          ..write('usedVocabularyIds: $usedVocabularyIds, ')
          ..write('hintCounts: $hintCounts, ')
          ..write('lastUsedAt: $lastUsedAt')
          ..write(')'))
        .toString();
  }

  @override
  int get hashCode => Object.hash(
    learningLanguage,
    occupationCode,
    sceneIds,
    presentedVocabularyIds,
    usedVocabularyIds,
    hintCounts,
    lastUsedAt,
  );
  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      (other is LearningRecordRow &&
          other.learningLanguage == this.learningLanguage &&
          other.occupationCode == this.occupationCode &&
          other.sceneIds == this.sceneIds &&
          other.presentedVocabularyIds == this.presentedVocabularyIds &&
          other.usedVocabularyIds == this.usedVocabularyIds &&
          other.hintCounts == this.hintCounts &&
          other.lastUsedAt == this.lastUsedAt);
}

class LearningRecordsCompanion extends UpdateCompanion<LearningRecordRow> {
  final Value<String> learningLanguage;
  final Value<String> occupationCode;
  final Value<String> sceneIds;
  final Value<String> presentedVocabularyIds;
  final Value<String> usedVocabularyIds;
  final Value<String> hintCounts;
  final Value<int> lastUsedAt;
  final Value<int> rowid;
  const LearningRecordsCompanion({
    this.learningLanguage = const Value.absent(),
    this.occupationCode = const Value.absent(),
    this.sceneIds = const Value.absent(),
    this.presentedVocabularyIds = const Value.absent(),
    this.usedVocabularyIds = const Value.absent(),
    this.hintCounts = const Value.absent(),
    this.lastUsedAt = const Value.absent(),
    this.rowid = const Value.absent(),
  });
  LearningRecordsCompanion.insert({
    required String learningLanguage,
    required String occupationCode,
    required String sceneIds,
    required String presentedVocabularyIds,
    required String usedVocabularyIds,
    required String hintCounts,
    required int lastUsedAt,
    this.rowid = const Value.absent(),
  }) : learningLanguage = Value(learningLanguage),
       occupationCode = Value(occupationCode),
       sceneIds = Value(sceneIds),
       presentedVocabularyIds = Value(presentedVocabularyIds),
       usedVocabularyIds = Value(usedVocabularyIds),
       hintCounts = Value(hintCounts),
       lastUsedAt = Value(lastUsedAt);
  static Insertable<LearningRecordRow> custom({
    Expression<String>? learningLanguage,
    Expression<String>? occupationCode,
    Expression<String>? sceneIds,
    Expression<String>? presentedVocabularyIds,
    Expression<String>? usedVocabularyIds,
    Expression<String>? hintCounts,
    Expression<int>? lastUsedAt,
    Expression<int>? rowid,
  }) {
    return RawValuesInsertable({
      if (learningLanguage != null) 'learning_language': learningLanguage,
      if (occupationCode != null) 'occupation_code': occupationCode,
      if (sceneIds != null) 'scene_ids': sceneIds,
      if (presentedVocabularyIds != null)
        'presented_vocabulary_ids': presentedVocabularyIds,
      if (usedVocabularyIds != null) 'used_vocabulary_ids': usedVocabularyIds,
      if (hintCounts != null) 'hint_counts': hintCounts,
      if (lastUsedAt != null) 'last_used_at': lastUsedAt,
      if (rowid != null) 'rowid': rowid,
    });
  }

  LearningRecordsCompanion copyWith({
    Value<String>? learningLanguage,
    Value<String>? occupationCode,
    Value<String>? sceneIds,
    Value<String>? presentedVocabularyIds,
    Value<String>? usedVocabularyIds,
    Value<String>? hintCounts,
    Value<int>? lastUsedAt,
    Value<int>? rowid,
  }) {
    return LearningRecordsCompanion(
      learningLanguage: learningLanguage ?? this.learningLanguage,
      occupationCode: occupationCode ?? this.occupationCode,
      sceneIds: sceneIds ?? this.sceneIds,
      presentedVocabularyIds:
          presentedVocabularyIds ?? this.presentedVocabularyIds,
      usedVocabularyIds: usedVocabularyIds ?? this.usedVocabularyIds,
      hintCounts: hintCounts ?? this.hintCounts,
      lastUsedAt: lastUsedAt ?? this.lastUsedAt,
      rowid: rowid ?? this.rowid,
    );
  }

  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    if (learningLanguage.present) {
      map['learning_language'] = Variable<String>(learningLanguage.value);
    }
    if (occupationCode.present) {
      map['occupation_code'] = Variable<String>(occupationCode.value);
    }
    if (sceneIds.present) {
      map['scene_ids'] = Variable<String>(sceneIds.value);
    }
    if (presentedVocabularyIds.present) {
      map['presented_vocabulary_ids'] = Variable<String>(
        presentedVocabularyIds.value,
      );
    }
    if (usedVocabularyIds.present) {
      map['used_vocabulary_ids'] = Variable<String>(usedVocabularyIds.value);
    }
    if (hintCounts.present) {
      map['hint_counts'] = Variable<String>(hintCounts.value);
    }
    if (lastUsedAt.present) {
      map['last_used_at'] = Variable<int>(lastUsedAt.value);
    }
    if (rowid.present) {
      map['rowid'] = Variable<int>(rowid.value);
    }
    return map;
  }

  @override
  String toString() {
    return (StringBuffer('LearningRecordsCompanion(')
          ..write('learningLanguage: $learningLanguage, ')
          ..write('occupationCode: $occupationCode, ')
          ..write('sceneIds: $sceneIds, ')
          ..write('presentedVocabularyIds: $presentedVocabularyIds, ')
          ..write('usedVocabularyIds: $usedVocabularyIds, ')
          ..write('hintCounts: $hintCounts, ')
          ..write('lastUsedAt: $lastUsedAt, ')
          ..write('rowid: $rowid')
          ..write(')'))
        .toString();
  }
}

abstract class _$AppDatabase extends GeneratedDatabase {
  _$AppDatabase(QueryExecutor e) : super(e);
  $AppDatabaseManager get managers => $AppDatabaseManager(this);
  late final $SettingsTable settings = $SettingsTable(this);
  late final $LearningRecordsTable learningRecords = $LearningRecordsTable(
    this,
  );
  @override
  Iterable<TableInfo<Table, Object?>> get allTables =>
      allSchemaEntities.whereType<TableInfo<Table, Object?>>();
  @override
  List<DatabaseSchemaEntity> get allSchemaEntities => [
    settings,
    learningRecords,
  ];
}

typedef $$SettingsTableCreateCompanionBuilder =
    SettingsCompanion Function({
      required String key,
      required String value,
      Value<int> rowid,
    });
typedef $$SettingsTableUpdateCompanionBuilder =
    SettingsCompanion Function({
      Value<String> key,
      Value<String> value,
      Value<int> rowid,
    });

class $$SettingsTableFilterComposer
    extends Composer<_$AppDatabase, $SettingsTable> {
  $$SettingsTableFilterComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnFilters<String> get key => $composableBuilder(
    column: $table.key,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get value => $composableBuilder(
    column: $table.value,
    builder: (column) => ColumnFilters(column),
  );
}

class $$SettingsTableOrderingComposer
    extends Composer<_$AppDatabase, $SettingsTable> {
  $$SettingsTableOrderingComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnOrderings<String> get key => $composableBuilder(
    column: $table.key,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get value => $composableBuilder(
    column: $table.value,
    builder: (column) => ColumnOrderings(column),
  );
}

class $$SettingsTableAnnotationComposer
    extends Composer<_$AppDatabase, $SettingsTable> {
  $$SettingsTableAnnotationComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  GeneratedColumn<String> get key =>
      $composableBuilder(column: $table.key, builder: (column) => column);

  GeneratedColumn<String> get value =>
      $composableBuilder(column: $table.value, builder: (column) => column);
}

class $$SettingsTableTableManager
    extends
        RootTableManager<
          _$AppDatabase,
          $SettingsTable,
          SettingRow,
          $$SettingsTableFilterComposer,
          $$SettingsTableOrderingComposer,
          $$SettingsTableAnnotationComposer,
          $$SettingsTableCreateCompanionBuilder,
          $$SettingsTableUpdateCompanionBuilder,
          (
            SettingRow,
            BaseReferences<_$AppDatabase, $SettingsTable, SettingRow>,
          ),
          SettingRow,
          PrefetchHooks Function()
        > {
  $$SettingsTableTableManager(_$AppDatabase db, $SettingsTable table)
    : super(
        TableManagerState(
          db: db,
          table: table,
          createFilteringComposer: () =>
              $$SettingsTableFilterComposer($db: db, $table: table),
          createOrderingComposer: () =>
              $$SettingsTableOrderingComposer($db: db, $table: table),
          createComputedFieldComposer: () =>
              $$SettingsTableAnnotationComposer($db: db, $table: table),
          updateCompanionCallback:
              ({
                Value<String> key = const Value.absent(),
                Value<String> value = const Value.absent(),
                Value<int> rowid = const Value.absent(),
              }) => SettingsCompanion(key: key, value: value, rowid: rowid),
          createCompanionCallback:
              ({
                required String key,
                required String value,
                Value<int> rowid = const Value.absent(),
              }) => SettingsCompanion.insert(
                key: key,
                value: value,
                rowid: rowid,
              ),
          withReferenceMapper: (p0) => p0
              .map((e) => (e.readTable(table), BaseReferences(db, table, e)))
              .toList(),
          prefetchHooksCallback: null,
        ),
      );
}

typedef $$SettingsTableProcessedTableManager =
    ProcessedTableManager<
      _$AppDatabase,
      $SettingsTable,
      SettingRow,
      $$SettingsTableFilterComposer,
      $$SettingsTableOrderingComposer,
      $$SettingsTableAnnotationComposer,
      $$SettingsTableCreateCompanionBuilder,
      $$SettingsTableUpdateCompanionBuilder,
      (SettingRow, BaseReferences<_$AppDatabase, $SettingsTable, SettingRow>),
      SettingRow,
      PrefetchHooks Function()
    >;
typedef $$LearningRecordsTableCreateCompanionBuilder =
    LearningRecordsCompanion Function({
      required String learningLanguage,
      required String occupationCode,
      required String sceneIds,
      required String presentedVocabularyIds,
      required String usedVocabularyIds,
      required String hintCounts,
      required int lastUsedAt,
      Value<int> rowid,
    });
typedef $$LearningRecordsTableUpdateCompanionBuilder =
    LearningRecordsCompanion Function({
      Value<String> learningLanguage,
      Value<String> occupationCode,
      Value<String> sceneIds,
      Value<String> presentedVocabularyIds,
      Value<String> usedVocabularyIds,
      Value<String> hintCounts,
      Value<int> lastUsedAt,
      Value<int> rowid,
    });

class $$LearningRecordsTableFilterComposer
    extends Composer<_$AppDatabase, $LearningRecordsTable> {
  $$LearningRecordsTableFilterComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnFilters<String> get learningLanguage => $composableBuilder(
    column: $table.learningLanguage,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get occupationCode => $composableBuilder(
    column: $table.occupationCode,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get sceneIds => $composableBuilder(
    column: $table.sceneIds,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get presentedVocabularyIds => $composableBuilder(
    column: $table.presentedVocabularyIds,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get usedVocabularyIds => $composableBuilder(
    column: $table.usedVocabularyIds,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get hintCounts => $composableBuilder(
    column: $table.hintCounts,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<int> get lastUsedAt => $composableBuilder(
    column: $table.lastUsedAt,
    builder: (column) => ColumnFilters(column),
  );
}

class $$LearningRecordsTableOrderingComposer
    extends Composer<_$AppDatabase, $LearningRecordsTable> {
  $$LearningRecordsTableOrderingComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnOrderings<String> get learningLanguage => $composableBuilder(
    column: $table.learningLanguage,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get occupationCode => $composableBuilder(
    column: $table.occupationCode,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get sceneIds => $composableBuilder(
    column: $table.sceneIds,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get presentedVocabularyIds => $composableBuilder(
    column: $table.presentedVocabularyIds,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get usedVocabularyIds => $composableBuilder(
    column: $table.usedVocabularyIds,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get hintCounts => $composableBuilder(
    column: $table.hintCounts,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<int> get lastUsedAt => $composableBuilder(
    column: $table.lastUsedAt,
    builder: (column) => ColumnOrderings(column),
  );
}

class $$LearningRecordsTableAnnotationComposer
    extends Composer<_$AppDatabase, $LearningRecordsTable> {
  $$LearningRecordsTableAnnotationComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  GeneratedColumn<String> get learningLanguage => $composableBuilder(
    column: $table.learningLanguage,
    builder: (column) => column,
  );

  GeneratedColumn<String> get occupationCode => $composableBuilder(
    column: $table.occupationCode,
    builder: (column) => column,
  );

  GeneratedColumn<String> get sceneIds =>
      $composableBuilder(column: $table.sceneIds, builder: (column) => column);

  GeneratedColumn<String> get presentedVocabularyIds => $composableBuilder(
    column: $table.presentedVocabularyIds,
    builder: (column) => column,
  );

  GeneratedColumn<String> get usedVocabularyIds => $composableBuilder(
    column: $table.usedVocabularyIds,
    builder: (column) => column,
  );

  GeneratedColumn<String> get hintCounts => $composableBuilder(
    column: $table.hintCounts,
    builder: (column) => column,
  );

  GeneratedColumn<int> get lastUsedAt => $composableBuilder(
    column: $table.lastUsedAt,
    builder: (column) => column,
  );
}

class $$LearningRecordsTableTableManager
    extends
        RootTableManager<
          _$AppDatabase,
          $LearningRecordsTable,
          LearningRecordRow,
          $$LearningRecordsTableFilterComposer,
          $$LearningRecordsTableOrderingComposer,
          $$LearningRecordsTableAnnotationComposer,
          $$LearningRecordsTableCreateCompanionBuilder,
          $$LearningRecordsTableUpdateCompanionBuilder,
          (
            LearningRecordRow,
            BaseReferences<
              _$AppDatabase,
              $LearningRecordsTable,
              LearningRecordRow
            >,
          ),
          LearningRecordRow,
          PrefetchHooks Function()
        > {
  $$LearningRecordsTableTableManager(
    _$AppDatabase db,
    $LearningRecordsTable table,
  ) : super(
        TableManagerState(
          db: db,
          table: table,
          createFilteringComposer: () =>
              $$LearningRecordsTableFilterComposer($db: db, $table: table),
          createOrderingComposer: () =>
              $$LearningRecordsTableOrderingComposer($db: db, $table: table),
          createComputedFieldComposer: () =>
              $$LearningRecordsTableAnnotationComposer($db: db, $table: table),
          updateCompanionCallback:
              ({
                Value<String> learningLanguage = const Value.absent(),
                Value<String> occupationCode = const Value.absent(),
                Value<String> sceneIds = const Value.absent(),
                Value<String> presentedVocabularyIds = const Value.absent(),
                Value<String> usedVocabularyIds = const Value.absent(),
                Value<String> hintCounts = const Value.absent(),
                Value<int> lastUsedAt = const Value.absent(),
                Value<int> rowid = const Value.absent(),
              }) => LearningRecordsCompanion(
                learningLanguage: learningLanguage,
                occupationCode: occupationCode,
                sceneIds: sceneIds,
                presentedVocabularyIds: presentedVocabularyIds,
                usedVocabularyIds: usedVocabularyIds,
                hintCounts: hintCounts,
                lastUsedAt: lastUsedAt,
                rowid: rowid,
              ),
          createCompanionCallback:
              ({
                required String learningLanguage,
                required String occupationCode,
                required String sceneIds,
                required String presentedVocabularyIds,
                required String usedVocabularyIds,
                required String hintCounts,
                required int lastUsedAt,
                Value<int> rowid = const Value.absent(),
              }) => LearningRecordsCompanion.insert(
                learningLanguage: learningLanguage,
                occupationCode: occupationCode,
                sceneIds: sceneIds,
                presentedVocabularyIds: presentedVocabularyIds,
                usedVocabularyIds: usedVocabularyIds,
                hintCounts: hintCounts,
                lastUsedAt: lastUsedAt,
                rowid: rowid,
              ),
          withReferenceMapper: (p0) => p0
              .map((e) => (e.readTable(table), BaseReferences(db, table, e)))
              .toList(),
          prefetchHooksCallback: null,
        ),
      );
}

typedef $$LearningRecordsTableProcessedTableManager =
    ProcessedTableManager<
      _$AppDatabase,
      $LearningRecordsTable,
      LearningRecordRow,
      $$LearningRecordsTableFilterComposer,
      $$LearningRecordsTableOrderingComposer,
      $$LearningRecordsTableAnnotationComposer,
      $$LearningRecordsTableCreateCompanionBuilder,
      $$LearningRecordsTableUpdateCompanionBuilder,
      (
        LearningRecordRow,
        BaseReferences<_$AppDatabase, $LearningRecordsTable, LearningRecordRow>,
      ),
      LearningRecordRow,
      PrefetchHooks Function()
    >;

class $AppDatabaseManager {
  final _$AppDatabase _db;
  $AppDatabaseManager(this._db);
  $$SettingsTableTableManager get settings =>
      $$SettingsTableTableManager(_db, _db.settings);
  $$LearningRecordsTableTableManager get learningRecords =>
      $$LearningRecordsTableTableManager(_db, _db.learningRecords);
}
