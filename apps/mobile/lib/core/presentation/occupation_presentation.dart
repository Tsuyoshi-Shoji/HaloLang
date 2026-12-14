import 'package:halolang/core/models/profile.dart';
import 'package:halolang/l10n/app_localizations.dart';

extension OccupationPresentation on Occupation {
  String label(AppLocalizations l10n) => switch (this) {
    Occupation.officeWorker => l10n.occupationOfficeWorker,
    Occupation.sales => l10n.occupationSales,
    Occupation.softwareEngineer => l10n.occupationSoftwareEngineer,
    Occupation.hospitality => l10n.occupationHospitality,
    Occupation.retail => l10n.occupationRetail,
    Occupation.foodService => l10n.occupationFoodService,
    Occupation.nurseCaregiver => l10n.occupationNurseCaregiver,
    Occupation.studentJobSeeker => l10n.occupationStudentJobSeeker,
    Occupation.manager => l10n.occupationManager,
    Occupation.marketing => l10n.occupationMarketing,
    Occupation.customerSupport => l10n.occupationCustomerSupport,
    Occupation.designer => l10n.occupationDesigner,
    Occupation.teacher => l10n.occupationTeacher,
    Occupation.logistics => l10n.occupationLogistics,
    Occupation.tourismGuide => l10n.occupationTourismGuide,
    Occupation.researcher => l10n.occupationResearcher,
    Occupation.governmentPublicService =>
      l10n.occupationGovernmentPublicService,
    Occupation.none => l10n.occupationNone,
    Occupation.student => l10n.mockOccupationStudent,
    Occupation.employee => l10n.mockOccupationEmployee,
    Occupation.selfEmployed => l10n.mockOccupationSelfEmployed,
    Occupation.homemaker => l10n.mockOccupationHomemaker,
    Occupation.other => l10n.mockOccupationOther,
  };
}
