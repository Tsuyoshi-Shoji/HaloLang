import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/features/tutorial/presentation/bloc/tutorial_cubit.dart';
import 'package:halolang/features/tutorial/presentation/widgets/tutorial_content.dart';
import 'package:halolang/l10n/app_localizations.dart';

class TutorialScreen extends StatelessWidget {
  const TutorialScreen({super.key});

  @override
  Widget build(BuildContext context) =>
      BlocConsumer<TutorialCubit, TutorialState>(
        listenWhen: (previous, current) =>
            previous.status != current.status &&
            current.status == OperationStatus.success,
        listener: (context, state) =>
            context.read<StartupBloc>().add(const StartupEvent.stepCompleted()),
        builder: (context, state) => PopScope(
          canPop: false,
          child: TutorialContent(
            page: state.page,
            isSaving: state.status == OperationStatus.loading,
            errorMessage: state.status == OperationStatus.failure
                ? AppLocalizations.of(context).startupSaveError
                : null,
            onPageChanged: context.read<TutorialCubit>().changePage,
            onCompleted: context.read<TutorialCubit>().complete,
          ),
        ),
      );
}
